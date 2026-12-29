// The rules behind a node's Firewall page: whether a change to its rules could
// lock people out of the web interface or SSH. No API calls, so it can be tested.
import { capital } from './format';
import type { Fact } from './confirm.svelte';

export type Rule = { pos: number; type: string; action: string; enable?: number; macro?: string; proto?: string; dport?: string; source?: string; dest?: string; iface?: string; sport?: string; 'icmp-type'?: string; comment?: string; log?: string; digest?: string };

export const WATCHED: [number, string][] = [[8006, 'the web interface (port 8006)'], [22, 'SSH (port 22)']];
/** Services whose ports matter here: protocol, first and last port. */
const MACRO_PORTS: Record<string, [string, number, number][]> = { SSH: [['tcp', 22, 22]], PMG: [['tcp', 8006, 8006]], Ceph: [['tcp', 3300, 3300], ['tcp', 6789, 6789], ['tcp', 6800, 7300]] };
const PROTO_NO: Record<string, string> = { '6': 'tcp', '17': 'udp' };
const NAMED: Record<string, number> = { ssh: 22 };

/** Does this rule cover incoming traffic (TCP unless said otherwise) on this port? */
export function covers(r: Rule, port: number, proto = 'tcp'): boolean {
  if (r.type !== 'in' || !r.enable) return false;
  if (r.macro) return (MACRO_PORTS[r.macro] ?? []).some(([p, a, b]) => p === proto && a <= port && port <= b);
  if (r.proto && (PROTO_NO[r.proto] ?? r.proto) !== proto) return false;
  if (!r.dport) return true;
  return r.dport.split(',').some((p) => {
    const [a, b] = p.trim().split(':').map((x) => NAMED[x.toLowerCase()] ?? Number(x || NaN));
    return b === undefined ? a === port : (Number.isNaN(a) ? 0 : a) <= port && port <= (Number.isNaN(b) ? 65535 : b);
  });
}

/** How a port fares, reading the rules top to bottom: open to all, open to some, blocked for some or all, or up to the default. */
export function portState<R extends Rule>(rules: R[], port: number, proto = 'tcp'): { state: 'open' | 'some' | 'blocked' | 'default'; by?: R; block?: R } {
  let some: R | undefined;
  for (const r of rules) {
    if (!covers(r, port, proto)) continue;
    if (r.action !== 'ACCEPT') return some ? { state: 'some', by: some, block: r } : { state: 'blocked', by: r };
    if (!r.source && !r.dest && !r.iface && !r.sport) return { state: 'open', by: r };
    some ??= r;
  }
  return some ? { state: 'some', by: some } : { state: 'default' };
}

/** Are these the same rules in the same places? Proxmox lists a rule's fields in a different order each time, and the digest covers the options too. */
export function sameRules(a: Rule[], b: Rule[]): boolean {
  const text = (l: Rule[]) => JSON.stringify(l.map((r) => Object.entries(r).filter(([k]) => k !== 'digest').map(([k, v]) => [k, String(v)]).sort(([x], [y]) => (x < y ? -1 : 1))));
  return text(a) === text(b);
}

const label = (r: Rule) => (r.comment ? `the rule “${r.comment}”` : r.pos >= 0 ? `rule ${r.pos}` : 'the new rule');

/**
 * What a change to the node's rules newly puts at risk. `after` and `before`
 * are the node's rules; the cluster's come after them, as Proxmox reads them.
 */
export function lockout(before: Rule[], after: Rule[], clusterRules: Rule[] = []): Fact[] {
  const facts: Fact[] = [];
  for (const [port, name] of WATCHED) {
    const a = portState([...before, ...clusterRules], port), b = portState([...after, ...clusterRules], port);
    if (b.state === 'blocked' && (a.state !== 'blocked' || (!!a.by?.source && !b.by?.source)))
      facts.push({ k: 'b', t: capital(`${label(b.by!)} blocks ${name}${b.by!.source ? ` from ${b.by!.source}` : ''}`) });
    else if (b.state === 'some' && b.block && a.state !== 'blocked' && !a.block)
      facts.push({ k: 'w', t: `${capital(name)} is then blocked except from ${b.by!.source ?? 'where a rule allows it'}` });
    else if ((a.state === 'open' || a.state === 'some') && b.state === 'default')
      facts.push({ k: 'w', t: `No rule allows ${name} any more, so only the node's own network and the “management” IP set can use it` });
    else if (a.state === 'open' && b.state === 'some')
      facts.push({ k: 'w', t: `Rules no longer allow ${name} from everywhere` });
  }
  return facts;
}

/** The rules with one moved up (negative) or down some places, renumbered; and the position Proxmox wants (it inserts before that one). */
export function moveRule(rules: Rule[], pos: number, by: number): { rules: Rule[]; moveto: number } | null {
  const to = pos + by;
  if (!by || to < 0 || to >= rules.length) return null;
  const l = [...rules];
  l.splice(to, 0, ...l.splice(pos, 1));
  return { rules: l.map((r, i) => ({ ...r, pos: i })), moveto: by < 0 ? to : to + 1 };
}

// ---- options -----------------------------------------------------------------------------

export const LEVELS = ['nolog', 'emerg', 'alert', 'crit', 'err', 'warning', 'notice', 'info', 'debug'];
/** One firewall option. `choices` is for kind 'choice'. `keep`: Proxmox's documentation and its firewall disagree on the default, so always write the value out. */
export type FwOpt = { k: string; label: string; help?: string; kind: 'bool' | 'num' | 'level' | 'text' | 'choice'; def: string; choices?: [value: string, label: string][]; keep?: boolean; more?: boolean; min?: number; max?: number; check?: (x: string) => string | void; group: string };
/** The node's firewall options, with Proxmox's defaults. `enable` has its own button. */
export const NODE_OPTS: FwOpt[] = [
  { group: 'Protection', k: 'nosmurfs', label: 'Smurf filter', help: 'Drops spoofed broadcast packets', kind: 'bool', def: '1' },
  { group: 'Protection', k: 'tcpflags', label: 'TCP flags filter', help: 'Drops packets with impossible flags', kind: 'bool', def: '0' },
  { group: 'Protection', k: 'ndp', label: 'IPv6 neighbour discovery (NDP)', help: 'IPv6 stops working without it', kind: 'bool', def: '1' },
  { group: 'Protection', k: 'protection_synflood', label: 'SYN flood protection', kind: 'bool', def: '0' },
  { group: 'Protection', k: 'protection_synflood_rate', more: true, label: 'SYN flood rate', help: 'New connections a second from one address', kind: 'num', def: '200' },
  { group: 'Protection', k: 'protection_synflood_burst', more: true, label: 'SYN flood burst', kind: 'num', def: '1000' },
  { group: 'Logging', k: 'log_level_in', label: 'Log incoming', kind: 'level', def: 'nolog' },
  { group: 'Logging', k: 'log_level_out', label: 'Log outgoing', kind: 'level', def: 'nolog' },
  { group: 'Logging', k: 'log_level_forward', label: 'Log forwarded', help: 'Only with the nftables firewall', kind: 'level', def: 'nolog' },
  { group: 'Logging', k: 'tcp_flags_log_level', label: 'Log the TCP flags filter', kind: 'level', def: 'nolog' },
  { group: 'Logging', k: 'smurf_log_level', label: 'Log the smurf filter', kind: 'level', def: 'nolog' },
  { group: 'Logging', k: 'log_nf_conntrack', label: 'Log connections', kind: 'bool', def: '0' },
  { group: 'Connection tracking', k: 'nf_conntrack_max', more: true, label: 'Most connections tracked', kind: 'num', def: '262144', min: 32768 },
  { group: 'Connection tracking', k: 'nf_conntrack_tcp_timeout_established', more: true, label: 'Forget idle connections after', help: 'Seconds', kind: 'num', def: '432000', min: 7875 },
  { group: 'Connection tracking', k: 'nf_conntrack_tcp_timeout_syn_recv', more: true, label: 'Forget half-open connections after', help: 'Seconds, 30 to 60', kind: 'num', def: '60', min: 30, max: 60 },
  { group: 'Connection tracking', k: 'nf_conntrack_allow_invalid', more: true, label: 'Allow invalid packets', kind: 'bool', def: '0' },
  { group: 'Connection tracking', k: 'nf_conntrack_helpers', more: true, label: 'Helpers', help: 'For example ftp;tftp', kind: 'text', def: '' },
  { group: 'Firewall program', k: 'nftables', label: 'Use the nftables firewall', help: 'Proxmox\'s newer firewall program instead of the iptables one', kind: 'bool', def: '0' },
];
const val = (o: FwOpt, x: unknown) => (o.kind === 'bool' ? (x == null || x === '' ? '' : Number(x) ? '1' : '0') : String(x ?? ''));

/** An option's value in words. */
export function optText(o: FwOpt, value: string): string {
  if (o.kind === 'bool') return value === '1' ? 'on' : 'off';
  if (o.kind === 'choice') return o.choices?.find(([x]) => x === value)?.[1] ?? value;
  return value === 'nolog' ? 'off' : value || 'none';
}

/** An option's value in use, and whether it was changed from the default. */
export function optValue(o: FwOpt, cfg: any): { value: string; changed: boolean } {
  const x = val(o, cfg?.[o.k]);
  return { value: x === '' ? o.def : x, changed: x !== '' && x !== o.def };
}

/** Only what differs from now is sent; a setting put back to its default is removed. */
export function optParams(cfg: any, v: Record<string, string>, opts = NODE_OPTS): Record<string, string | number> {
  const out: Record<string, string | number> = {}, del: string[] = [];
  for (const o of opts) {
    const want = o.kind === 'bool' ? (v[o.k] ? '1' : '0') : (v[o.k] ?? '').trim() || o.def;
    if (want === optValue(o, cfg).value) continue;
    if (want === o.def && !o.keep) del.push(o.k); else out[o.k] = want;
  }
  if (del.length) out.delete = del.join(',');
  return out;
}
