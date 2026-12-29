// The cluster's and guests' firewall options, with Proxmox's defaults. The
// nodes' are in nodefw.ts, with the code that reads and compares them.
// `enable` isn't listed: it has its own button.
import type { FwOpt } from './nodefw';

const POLICY: [string, string][] = [['ACCEPT', 'allowed'], ['DROP', 'blocked silently'], ['REJECT', 'rejected']];
const G = 'When no rule matches';

export const CLUSTER_OPTS: FwOpt[] = [
  { group: G, k: 'policy_in', label: 'Incoming traffic is', kind: 'choice', choices: POLICY, def: 'DROP' },
  { group: G, k: 'policy_out', label: 'Outgoing traffic is', kind: 'choice', choices: POLICY, def: 'ACCEPT' },
  { group: G, k: 'policy_forward', label: 'Forwarded traffic is', help: 'Only with the nftables firewall', kind: 'choice', choices: POLICY.slice(0, 2), def: 'ACCEPT' },
  { group: 'Logging and filters', k: 'rate_enable', label: 'Limit how much is logged', kind: 'bool', def: '1' },
  { group: 'Logging and filters', k: 'rate_rate', label: 'Log at most', help: 'Like 1/second or 30/minute', kind: 'text', def: '1/second', check: (x) => (/^[1-9]\d*\/(second|minute|hour|day)$/.test(x) ? undefined : 'A number, a slash, then second, minute, hour or day.') },
  { group: 'Logging and filters', k: 'rate_burst', label: 'Lines before the limit starts', kind: 'num', def: '5', min: 0, max: 10000 },
  { group: 'Logging and filters', k: 'ebtables', label: 'Filter Ethernet frames too', help: 'ebtables; needed for the MAC address filter', kind: 'bool', def: '1' },
];

export const GUEST_OPTS: FwOpt[] = [
  { group: G, k: 'policy_in', label: 'Incoming traffic is', kind: 'choice', choices: POLICY, def: 'DROP' },
  { group: G, k: 'policy_out', label: 'Outgoing traffic is', kind: 'choice', choices: POLICY, def: 'ACCEPT' },
  { group: 'Always allowed', k: 'dhcp', label: 'DHCP', help: 'Lets the guest get its address', kind: 'bool', def: '1', keep: true },
  { group: 'Always allowed', k: 'ndp', label: 'IPv6 neighbour discovery (NDP)', help: 'IPv6 stops working without it', kind: 'bool', def: '1' },
  { group: 'Always allowed', k: 'radv', label: 'Router advertisements', help: 'Lets the guest act as an IPv6 router', kind: 'bool', def: '0' },
  { group: 'Spoofing', k: 'macfilter', label: 'MAC address filter', help: 'The guest can only send from its own MAC address', kind: 'bool', def: '1' },
  { group: 'Spoofing', k: 'ipfilter', label: 'IP address filter', help: 'Only addresses in the ipfilter-net0, ipfilter-net1… IP sets work; a container\'s own are added', kind: 'bool', def: '0' },
  { group: 'Logging', k: 'log_level_in', label: 'Log incoming', kind: 'level', def: 'nolog' },
  { group: 'Logging', k: 'log_level_out', label: 'Log outgoing', kind: 'level', def: 'nolog' },
];

// Proxmox keeps the log limit in one setting: 'enable=1,burst=5,rate=1/second'.
const RATE = ['enable', 'rate', 'burst'] as const;

/** The options with the log limit taken apart, as CLUSTER_OPTS lists it. */
export function splitRate(cfg: any): any {
  const out = { ...cfg };
  for (const p of String(cfg?.log_ratelimit ?? '').split(',').filter(Boolean)) {
    const i = p.indexOf('=');
    out['rate_' + (i < 0 ? 'enable' : p.slice(0, i))] = i < 0 ? p : p.slice(i + 1);
  }
  return out;
}

/** Changes made to the split options, with the log limit put back together. */
export function joinRate(cfg: any, p: Record<string, string | number>): Record<string, string | number> {
  const { delete: d, ...rest } = p;
  const dels = String(d ?? '').split(',').filter(Boolean);
  const out: Record<string, string | number> = Object.fromEntries(Object.entries(rest).filter(([k]) => !k.startsWith('rate_')));
  const del = dels.filter((k) => !k.startsWith('rate_'));
  if (dels.length !== del.length || Object.keys(rest).some((k) => k.startsWith('rate_'))) {
    const old = splitRate(cfg);
    const v = Object.fromEntries(RATE.map((k) => ['rate_' + k, dels.includes('rate_' + k) ? '' : String(rest['rate_' + k] ?? old['rate_' + k] ?? '')]));
    if (RATE.every((k) => !v['rate_' + k])) del.push('log_ratelimit');
    else out.log_ratelimit = [`enable=${v.rate_enable || 1}`, ...(v.rate_burst ? [`burst=${v.rate_burst}`] : []), ...(v.rate_rate ? [`rate=${v.rate_rate}`] : [])].join(',');
  }
  if (del.length) out.delete = del.join(',');
  return out;
}
