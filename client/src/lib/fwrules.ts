// The form fields of one firewall rule, shared by adding, copying and editing
// one, and what they send to Proxmox. The dialogs are in creators.ts and editors.ts.
import { opt } from './api';
import { clean, type Field, type Opt, type Vals } from './form.svelte';
import { loadRefs, addrFields, addrValue, ifaceField, sportField, logField, dirOptions, forwardCheck, hasPorts, isIcmp } from './firewall';

// ---- services ----------------------------------------------------------------------

type Macro = { macro: string; descr?: string };
/** For when Proxmox's own list can't be read. */
const COMMON: Macro[] = ['Ceph', 'DNS', 'HTTP', 'HTTPS', 'NFS', 'Ping', 'SMB', 'SSH'].map((macro) => ({ macro }));

/** Every service Proxmox knows, by name. The one a rule uses now is always listed, so saving never drops it. */
export function serviceOptions(list: Macro[] | null, cur = ''): Opt[] {
  const l = [...(list?.length ? list : COMMON)].sort((a, b) => a.macro.localeCompare(b.macro));
  if (cur && !l.some((m) => m.macro === cur)) l.unshift({ macro: cur });
  return [['', 'custom (choose a protocol)'], ...l.map((m): Opt => [m.macro, m.descr && m.descr !== m.macro ? `${m.macro} · ${m.descr}` : m.macro])];
}

// ---- protocols ---------------------------------------------------------------------

/** The rest of the protocols Proxmox's own interface offers. */
const OTHER_PROTOS = `
igmp ggp ipencap st egp igp pup hmp xns-idp rdp iso-tp4 dccp xtp ddp idpr-cmtp ipv6 ipv6-route ipv6-frag idrp rsvp gre esp ah skip ipv6-nonxt
ipv6-opts vmtp eigrp ospf ax.25 ipip etherip encap pim ipcomp vrrp l2tp isis sctp fc mobility-header udplite mpls-in-ip hip shim6 wesp rohc`.trim().split(/\s+/);
export function protoOptions(cur = ''): Opt[] {
  const l: Opt[] = [['tcp', 'TCP'], ['udp', 'UDP'], ['icmp', 'ICMP'], ['ipv6-icmp', 'ICMPv6'], ['', 'any'], ...OTHER_PROTOS.map((p): Opt => [p, p])];
  return l.some(([p]) => p === cur) ? l : [...l, [cur, cur]];
}

// ---- ICMP types --------------------------------------------------------------------

const types = (s: string): Opt[] => s.trim().split(/\s+/).map((x) => { const [no, name] = x.split('='); return [name, `${name} (${no})`]; });
const ICMP4 = types(`
0=echo-reply 3=destination-unreachable 3/0=network-unreachable 3/1=host-unreachable 3/2=protocol-unreachable 3/3=port-unreachable
3/4=fragmentation-needed 3/5=source-route-failed 3/6=network-unknown 3/7=host-unknown 3/9=network-prohibited 3/10=host-prohibited
3/11=TOS-network-unreachable 3/12=TOS-host-unreachable 3/13=communication-prohibited 3/14=host-precedence-violation 3/15=precedence-cutoff
4=source-quench 5=redirect 5/0=network-redirect 5/1=host-redirect 5/2=TOS-network-redirect 5/3=TOS-host-redirect 8=echo-request 9=router-advertisement
10=router-solicitation 11=time-exceeded 11/0=ttl-zero-during-transit 11/1=ttl-zero-during-reassembly 12=parameter-problem 12/0=ip-header-bad
12/1=required-option-missing 13=timestamp-request 14=timestamp-reply 17=address-mask-request 18=address-mask-reply`);
const ICMP6 = types(`
1=destination-unreachable 1/0=no-route 1/1=communication-prohibited 1/2=beyond-scope 1/3=address-unreachable 1/4=port-unreachable 1/5=failed-policy
1/6=reject-route 2=packet-too-big 3=time-exceeded 3/0=ttl-zero-during-transit 3/1=ttl-zero-during-reassembly 4=parameter-problem 4/0=bad-header
4/1=unknown-header-type 4/2=unknown-option 128=echo-request 129=echo-reply 133=router-solicitation 134=router-advertisement 135=neighbour-solicitation
136=neighbour-advertisement 137=redirect`);

/** The ICMP types a rule can be limited to. */
export function icmpOptions(proto: string, cur = ''): Opt[] {
  if (!isIcmp(proto)) return [['', 'all']];
  const l: Opt[] = [['', 'all'], ...(proto === 'icmp' ? ICMP4 : ICMP6)];
  return l.some(([x]) => x === cur) ? l : [...l, [cur, /^\d+$/.test(cur) ? `type ${cur}` : cur]];
}

// ---- the form ------------------------------------------------------------------------

/** The fields for a rule. `r` fills them in; without it, the rarely needed ones are under "More options". */
export async function ruleFields(base: string, r?: any): Promise<Field[]> {
  const more = !r;
  const [refs, iface, macros] = await Promise.all([loadRefs(base), ifaceField(base, r?.iface, more), opt<Macro[]>('/cluster/firewall/macros')]);
  // Older rules can have their ICMP type in the port field.
  const icmp = r?.['icmp-type'] || (isIcmp(r?.proto) && r.dport) || '';
  const custom = (v: Vals) => !v.macro;
  return [
    { k: 'type', label: 'Direction', type: 'select', def: r?.type, options: dirOptions(base, r?.type) },
    { k: 'action', label: 'Action', type: 'select', def: r?.action, options: [['ACCEPT', 'Allow'], ['DROP', 'Block (silently)'], ['REJECT', 'Reject']], check: forwardCheck },
    { k: 'macro', label: 'Service', type: 'select', def: r?.macro, options: serviceOptions(macros, r?.macro), wide: true },
    { k: 'proto', label: 'Protocol', type: 'select', def: r ? r.proto : 'tcp', show: custom, options: protoOptions(r?.proto) },
    { k: 'dport', label: 'Port', def: icmp ? '' : r?.dport, placeholder: 'e.g. 8080 or 8000:8100', show: (v) => custom(v) && hasPorts(v.proto) },
    { k: 'icmp-type', label: 'ICMP type', type: 'select', def: icmp, help: 'Ping is echo-request', show: (v) => custom(v) && isIcmp(v.proto), options: (v) => icmpOptions(v.proto, v.proto === r?.proto ? icmp : '') },
    ...addrFields('source', 'From', r?.source ?? '', refs, { any: 'anywhere' }),
    ...addrFields('dest', 'To', r?.dest ?? '', refs, { any: 'anywhere', more }),
    ...iface, sportField(r?.sport, more), logField(r?.log, more),
    { k: 'comment', label: 'Note', def: r?.comment, wide: true },
    { k: 'enable', label: 'Turn the rule on', type: 'check', def: !r || r.enable ? '1' : '' },
  ];
}

const KEYS = ['type', 'action', 'macro', 'proto', 'dport', 'icmp-type', 'sport', 'iface', 'log', 'source', 'dest', 'comment'];
/** The rule a filled-in form describes; what isn't set is ''. */
export function ruleValues(v: Vals): Vals {
  const x: Vals = Object.fromEntries(KEYS.map((k) => [k, v[k] ?? '']));
  Object.assign(x, { source: addrValue(v, 'source'), dest: addrValue(v, 'dest'), enable: v.enable ? '1' : '' });
  if (x.log === 'nolog') x.log = '';
  if (x.macro) x.proto = x.dport = x['icmp-type'] = '';
  // Proxmox takes a type's number only in the port field.
  if (/^\d+$/.test(x['icmp-type'])) { x.dport = x['icmp-type']; x['icmp-type'] = ''; }
  return x;
}
/** What to send for it. A change also has to name what is to be emptied. */
export const ruleParams = (x: Vals, change = false) => clean({ ...x, enable: x.enable ? 1 : 0, delete: change && KEYS.filter((k) => !x[k]).join(',') });
