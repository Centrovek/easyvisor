// The firewall list: one line per rule with what it matches on each side of the
// host, much as iptables prints it. No API calls, so it can be tested.
import type { Lane } from './fwpicture';
import type { Rule } from './nodefw';
import { addrText, isIcmp } from './firewall';
import { MACROS } from './fwmacros.gen';

export type Tone = 'ok' | 'bad' | 'warn' | 'none';
export type Line = {
  lane: Lane; tone: Tone; /** ACCEPT, DROP or REJECT, as Proxmox writes it */ action: string;
  /** What the rule's note calls it; '' when it has none. */ name: string;
  /** Each a list, one entry under the other. The ones about ports go together, line by line. */
  sources: string[]; srcPorts: string[]; hostIn: string[]; protos: string[]; hostOut: string[]; dests: string[]; dstPorts: string[];
  /** The address on the host's own side, when the rule names one. */ hostAddr: string;
  /** The network card or interface. */ iface: string; service: string; icmp: string[]; log: string;
};

const NUMBERS: Record<string, string> = { '1': 'icmp', '6': 'tcp', '17': 'udp', '41': 'ipv6', '47': 'gre', '50': 'esp', '51': 'ah', '58': 'icmpv6', '89': 'ospf', '94': 'ipip', '132': 'sctp' };
const protoName = (p: string) => NUMBERS[p] ?? p;

/** Services whose port is better known for other things: 9100 is rarely a printer in a home lab. */
const MISLEADING = ['Jetdirect', 'Webcache'];
/** The service a single port belongs to, where only one does. */
const byPort = new Map<string, string>();
for (const [name, l] of Object.entries(MACROS)) {
  if (MISLEADING.includes(name) || !/^\d+$/.test(l[0][1]) || l.some((x) => x[1] !== l[0][1] || x[2])) continue;
  for (const [proto, port] of l) { const k = `${proto}/${port}`; byPort.set(k, byPort.has(k) && byPort.get(k) !== name ? '' : name); }
}
byPort.set('tcp/8006', 'Proxmox');
/** "22 (SSH)": the port, and the service where it is known. */
export function portText(proto: string, port: string, service = ''): string {
  const name = service || byPort.get(`${protoName(proto)}/${port}`) || '';
  return name ? `${port} (${name})` : port;
}

/** What a rule matches, one entry for each part of a service. */
export function partsOf(r: Partial<Rule>): { proto: string; dport: string; sport: string; icmp: string }[] {
  const l = r.macro ? MACROS[r.macro] : undefined;
  if (l) return l.map(([p, d, s]) => ({ proto: protoName(p), dport: isIcmp(p) ? '' : d, sport: s, icmp: isIcmp(p) ? d : '' }));
  const proto = protoName(r.proto ?? ''), icmp = isIcmp(proto);
  return [{ proto, dport: icmp ? '' : r.dport ?? '', sport: r.sport ?? '', icmp: r['icmp-type'] || (icmp ? r.dport ?? '' : '') }];
}

const split = (x?: string) => (x ? x.split(',').map((a) => addrText(a.trim())) : [addrText('')]);

/** One lane as a line of the list. What a side has nothing to say about stays empty. */
export function lineOf(l: Lane): Line {
  const base = { lane: l, name: l.note ?? '', sources: [], srcPorts: [], hostIn: [], protos: [], hostOut: [], dests: [], dstPorts: [], hostAddr: '', iface: l.iface ?? '', service: '', icmp: [], log: '' };
  const tone: Tone = l.off || l.never || l.allow === null ? 'none' : l.allow ? 'ok' : l.reject ? 'warn' : 'bad';
  const action = l.allow === null ? '' : l.allow ? 'ACCEPT' : l.reject ? 'REJECT' : 'DROP';
  const r = l.match;
  if (!r) return { ...base, tone, action, sources: l.dir !== 'out' && l.from ? [l.from] : [], dests: l.dir !== 'in' && l.to ? [l.to] : [] };
  const parts = partsOf(r), known = !!r.macro && !!MACROS[r.macro];
  const any = '*';
  // A service without ports (ping) still says its name where the ports go.
  const to = parts.map((p) => (p.dport ? portText(p.proto, p.dport, r.macro) : r.macro ? r.macro : any));
  const from = parts.map((p) => p.sport || any);
  const inbound = l.dir === 'in', outbound = l.dir === 'out';
  return {
    ...base, tone, action,
    sources: outbound ? [] : split(r.source), srcPorts: outbound ? [] : from, hostIn: inbound ? to : [],
    protos: parts.map((p) => p.proto || (known || !r.macro ? any : '?')),
    hostOut: outbound ? from : [], dests: inbound ? [] : split(r.dest), dstPorts: inbound ? [] : to,
    hostAddr: inbound && r.dest ? split(r.dest).join(', ') : outbound && r.source ? split(r.source).join(', ') : '',
    service: r.macro ?? '', icmp: [...new Set(parts.map((p) => p.icmp).filter(Boolean))], log: r.log && r.log !== 'nolog' ? r.log : '',
  };
}

/** A rule as a row of the basic list, with both sides as Proxmox keeps them. */
export type Basic = { rule: any; /** it stands in the cluster's list */ cluster: boolean; /** the security group it brings in */ group: string; action: string; protos: string[]; sources: string[]; srcPorts: string[]; dests: string[]; dstPorts: string[] };
export function basicOf(r: any, cluster = false): Basic {
  if (r.type === 'group') return { rule: r, cluster, group: r.action, action: '', protos: [], sources: [], srcPorts: [], dests: [], dstPorts: [] };
  const parts = partsOf(r), side = (x?: string) => (x ? split(x) : ['any']);
  return {
    rule: r, cluster, group: '', action: r.action, protos: parts.map((p) => p.proto || (r.macro && !MACROS[r.macro] ? '?' : 'any')),
    sources: side(r.source), srcPorts: parts.map((p) => p.sport || 'any'),
    dests: side(r.dest), dstPorts: parts.map((p) => (p.dport ? portText(p.proto, p.dport, r.macro) : r.macro || p.icmp || 'any')),
  };
}
