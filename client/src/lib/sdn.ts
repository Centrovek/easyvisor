// The rules behind the SDN pages: what is waiting to be applied, how zones,
// fabrics, route maps and prefix lists are written, and what an edit sends.
// No API calls or dialogs here, so all of it can be tested; the forms are in
// sdnforms.ts.
//
// SDN changes are saved first and take effect only when applied. Asked with
// pending=1, Proxmox lists each object as it runs now, with `state` (new,
// changed or deleted) and `pending`, the values it will have.
import type { Fact } from './confirm.svelte';
import type { Vals } from './form.svelte';
import type { Params } from './api';

export const SDN = '/cluster/sdn';
export const ZONE_TYPES: Record<string, string> = { simple: 'Simple', vlan: 'VLAN', qinq: 'QinQ', vxlan: 'VXLAN', evpn: 'EVPN' };
export const PROTOCOLS: Record<string, string> = { openfabric: 'OpenFabric', ospf: 'OSPF', bgp: 'BGP', wireguard: 'WireGuard', isis: 'IS-IS' };
export const CONTROLLER_TYPES: Record<string, string> = { evpn: 'EVPN', bgp: 'BGP', isis: 'IS-IS', faucet: 'Faucet' };

export type State = 'new' | 'changed' | 'deleted' | '';
export const stateOf = (x: any): State => (['new', 'changed', 'deleted'].includes(x?.state) ? x.state : '');
/** The object as it will be once changes are applied: its waiting values over the ones in use. */
export function next<T extends Record<string, any>>(x: T): T {
  const out: any = { ...x };
  for (const [k, v] of Object.entries(x?.pending ?? {})) { if (v === 'deleted' || v === null) delete out[k]; else out[k] = v; }
  delete out.pending;
  return out;
}

/** Fill in what identifies an object. Proxmox names some new ones only inside `pending`. */
export function named<T extends Record<string, any>>(x: T, keys: string[]): T {
  const miss = keys.filter((k) => x[k] === undefined && x.pending?.[k] !== undefined);
  return miss.length ? { ...x, ...Object.fromEntries(miss.map((k) => [k, x.pending[k]])) } : x;
}

export const words = (s: unknown): string[] => (Array.isArray(s) ? s.map(String) : String(s ?? '').split(/[\s,;]+/)).filter(Boolean);
export const on = (x: unknown) => !!x && x !== '0';

// ---- "a=1,b=2" -------------------------------------------------------------------

export type Props = Record<string, string>;
/** Proxmox gives some of these as text and some already taken apart. */
export function parseProps(x: unknown): Props {
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, String(v)]));
  return Object.fromEntries(String(x ?? '').split(',').filter(Boolean).map((p) => { const i = p.indexOf('='); return i < 0 ? [p, ''] : [p.slice(0, i).trim(), p.slice(i + 1).trim()]; }));
}
export const printProps = (o: Record<string, string | number | undefined>) => Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${v}`).join(',');
/** One of Proxmox's strings kept as it is, whatever is in it; an object is written out. */
export const raw = (x: unknown): string => (typeof x === 'string' ? x : printProps(parseProps(x)));

// ---- what an edit sends -------------------------------------------------------------

/** How a type of object takes "delete": one comma-separated string, or a list. */
export type DelStyle = 'text' | 'list';
/**
 * The parameters for what the form says. Filled settings are sent; ones that
 * were set and are now empty go in `delete`; undefined ones are left alone.
 * Without `old`, nothing is deleted.
 */
export function params(want: Record<string, string | number | string[] | undefined>, old: Record<string, any> | null, style: DelStyle = 'text'): Params {
  const out: Params = {}, del: string[] = [];
  for (const [k, v] of Object.entries(want)) {
    if (v === undefined) continue;
    if (v !== '' && !(Array.isArray(v) && !v.length)) out[k] = v;
    else if (old && old[k] !== undefined && old[k] !== '' && !(Array.isArray(old[k]) && !old[k].length)) del.push(k);
  }
  if (del.length) out.delete = style === 'list' ? del : del.join(',');
  return out;
}

// ---- checks -----------------------------------------------------------------------

export const idCheck = (x: string) => (/^[A-Za-z][A-Za-z0-9]{0,6}[A-Za-z0-9]$/.test(x) ? undefined : '2 to 8 letters or digits, starting with a letter.');
export const longIdCheck = (x: string) => (/^[A-Za-z][A-Za-z0-9_-]{0,62}[A-Za-z0-9]$/.test(x) ? undefined : 'At least 2 letters, digits, - or _, starting with a letter and not ending with - or _.');
/** Route map and prefix list names. */
export const listIdCheck = (x: string) =>
  !/^[A-Za-z0-9]([A-Za-z0-9_-]{0,30}[A-Za-z0-9])?$/.test(x) ? 'Up to 32 letters, digits, - or _, starting and ending with a letter or digit.'
    : /^pve_|^(MAP_VTEP_IN|MAP_VTEP_OUT|correct_src)$/.test(x) ? 'Proxmox keeps this name for itself.' : undefined;

const isIp4 = (x: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(x) && x.split('.').every((n) => +n <= 255);
const isIp6 = (x: string) => { if (!/^[0-9a-f:.]+$/i.test(x) || !x.includes(':')) return false; try { new URL(`http://[${x}]/`); return true; } catch { return false; } };
export const ipCheck = (x: string) => (isIp4(x.trim()) || isIp6(x.trim()) ? undefined : 'An IP address, like 10.0.0.1.');
export const ip4Check = (x: string) => (isIp4(x.trim()) ? undefined : 'An IPv4 address, like 10.0.0.1.');
export const ip6Check = (x: string) => (isIp6(x.trim()) ? undefined : 'An IPv6 address, like fd00::1.');
const isCidr = (x: string, ip: (a: string) => boolean, max: number) => { const m = /^([^/]+)\/(\d{1,3})$/.exec(x.trim()); return !!m && ip(m[1]) && +m[2] <= max; };
export const cidr4Check = (x: string) => (isCidr(x, isIp4, 32) ? undefined : 'An IPv4 network, like 10.0.0.0/24.');
export const cidr6Check = (x: string) => (isCidr(x, isIp6, 128) ? undefined : 'An IPv6 network, like fd00::/64.');
export const cidrCheck = (x: string) => (isCidr(x, isIp4, 32) || isCidr(x, isIp6, 128) ? undefined : 'A network, like 10.0.0.0/24 or fd00::/64.');
export const cidrsCheck = (x: string) => (words(x).every((c) => !cidrCheck(c)) ? undefined : 'Networks separated by commas, like 10.0.0.0/24.');
export const ipsCheck = (x: string) => (words(x).every((c) => !ipCheck(c)) ? undefined : 'Addresses separated by commas.');
export const macCheck = (x: string) => (/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(x.trim()) ? undefined : 'A MAC address, like BC:24:11:00:00:01.');

// ---- subnets -----------------------------------------------------------------------

export type Range = { from: string; to: string };
/** The DHCP ranges of a subnet, however Proxmox lists them. */
export const readRanges = (x: unknown): Range[] => [x ?? []].flat().map((r) => { const p = parseProps(r); return { from: p['start-address'] ?? '', to: p['end-address'] ?? '' }; }).filter((r) => r.from);
export const rangeText = (l: Range[]) => l.map((r) => `${r.from}-${r.to}`).join('\n');
/** "10.0.0.100-10.0.0.200", one per line, as Proxmox takes them; null if a line isn't a range. */
export function parseRanges(text: string): string[] | null {
  const out: string[] = [];
  for (const l of text.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\S+?)\s*(?:-|–|\s)\s*(\S+)$/.exec(l);
    if (!m || ipCheck(m[1]) || ipCheck(m[2])) return null;
    out.push(printProps({ 'start-address': m[1], 'end-address': m[2] }));
  }
  return out;
}
export const rangesCheck = (x: string) => (parseRanges(x) ? undefined : 'One range per line, like 10.0.0.100-10.0.0.200.');

// ---- prefix lists -------------------------------------------------------------------

export type PrefixEntry = { action: string; prefix: string; ge?: string; le?: string };
export function prefixText(x: unknown): string {
  const p = parseProps(x);
  const len = p.ge && p.le ? `, only /${p.ge} to /${p.le} inside it` : p.ge ? `, only /${p.ge} and smaller networks inside it` : p.le ? `, and networks inside it down to /${p.le}` : '';
  return `${p.action === 'deny' ? 'Leave out' : 'Take'} ${p.prefix ?? '?'}${len}`;
}
/** An entry as Proxmox takes it, keeping settings the form doesn't show (its sequence number). */
export const prefixEntry = (v: PrefixEntry, old?: unknown) => printProps({ ...(old ? parseProps(old) : {}), action: v.action, prefix: v.prefix.trim(), ge: v.ge ?? '', le: v.le ?? '' });
export function lengthCheck(x: string, prefix: string): string | undefined {
  const own = +(/\/(\d+)$/.exec(prefix.trim())?.[1] ?? 0), max = prefix.includes(':') ? 128 : 32;
  return /^\d+$/.test(x) && +x >= own && +x <= max ? undefined : `A number from ${own} to ${max}.`;
}

// ---- route maps -----------------------------------------------------------------------

type KeyKind = 'none' | 'number' | 'ip4' | 'ip6' | 'ip' | 'prefix-list' | 'route-type' | 'text';
export type KeyDef = { label: string; kind: KeyKind };
export const MATCH: Record<string, KeyDef> = {
  'ip-address-prefix-list': { label: 'IPv4 route is in prefix list', kind: 'prefix-list' },
  'ip6-address-prefix-list': { label: 'IPv6 route is in prefix list', kind: 'prefix-list' },
  'ip-next-hop-prefix-list': { label: 'IPv4 next hop is in prefix list', kind: 'prefix-list' },
  'ip6-next-hop-prefix-list': { label: 'IPv6 next hop is in prefix list', kind: 'prefix-list' },
  'ip-next-hop-address': { label: 'IPv4 next hop is', kind: 'ip4' },
  'ip6-next-hop-address': { label: 'IPv6 next hop is', kind: 'ip6' },
  'route-type': { label: 'EVPN route type is', kind: 'route-type' },
  vni: { label: 'VXLAN ID (VNI) is', kind: 'number' },
  metric: { label: 'Metric is', kind: 'number' },
  'local-preference': { label: 'Local preference is', kind: 'number' },
  peer: { label: 'Comes from peer', kind: 'text' },
};
export const SET: Record<string, KeyDef> = {
  'local-preference': { label: 'Local preference to', kind: 'number' },
  metric: { label: 'Metric to', kind: 'number' },
  weight: { label: 'Weight to', kind: 'number' },
  tag: { label: 'Tag to', kind: 'number' },
  src: { label: 'Source address to', kind: 'ip' },
  'ip-next-hop': { label: 'IPv4 next hop to', kind: 'ip4' },
  'ip-next-hop-peer-address': { label: "IPv4 next hop to the peer's address", kind: 'none' },
  'ip-next-hop-unchanged': { label: 'IPv4 next hop unchanged', kind: 'none' },
  'ip6-next-hop': { label: 'IPv6 next hop to', kind: 'ip6' },
  'ip6-next-hop-peer-address': { label: "IPv6 next hop to the peer's address", kind: 'none' },
  'ip6-next-hop-prefer-global': { label: 'IPv6 next hop to the global address', kind: 'none' },
};
export const ROUTE_TYPES: Record<string, string> = { ead: 'Ethernet auto-discovery (1)', macip: 'MAC and IP address (2)', multicast: 'Multicast (3)', es: 'Ethernet segment (4)', prefix: 'IP prefix (5)' };
export function valueCheck(kind: KeyKind, x: string): string | undefined {
  if (kind === 'ip4') return ip4Check(x);
  if (kind === 'ip6') return ip6Check(x);
  if (kind === 'ip') return ipCheck(x);
  if (kind === 'number') return /^\d+$/.test(x) && +x >= 1 && +x < 2 ** 32 ? undefined : 'A whole number from 1.';
}
/** One "match" or "set" line in words. */
export function lineText(defs: Record<string, KeyDef>, x: unknown): string {
  const p = parseProps(x), d = defs[p.key];
  return !d ? raw(x) : d.kind === 'none' ? d.label : `${d.label} ${d.kind === 'route-type' ? ROUTE_TYPES[p.value] ?? p.value : p.value ?? ''}`;
}
/** Entries grouped by route map, in the order they are tried. */
export function byMap(entries: any[]): { id: string; entries: any[] }[] {
  const m = new Map<string, any[]>();
  for (const e of entries) m.set(e['route-map-id'], [...(m.get(e['route-map-id']) ?? []), e]);
  return [...m].sort((a, b) => a[0].localeCompare(b[0])).map(([id, l]) => ({ id, entries: l.sort((a, b) => a.order - b.order) }));
}

// ---- fabrics ---------------------------------------------------------------------------

/** What a node's interface can have in each protocol. BGP peers without addresses, and Proxmox refuses them there. */
export const ifaceAddr = (protocol: string): { ip: boolean; ip6: boolean } => ({ ip: protocol !== 'bgp', ip6: protocol !== 'bgp' && protocol !== 'ospf' });
/**
 * The interface list from the form's ticks (`if_<name>`) and addresses
 * (`ip_<name>`, `ip6_<name>`), keeping settings the form doesn't show.
 */
export function fabricIfaces(v: Vals, names: string[], protocol: string, old: unknown[] = []): string[] {
  const have = new Map(old.map((x) => [parseProps(x).name, parseProps(x)]));
  const a = ifaceAddr(protocol);
  return names.filter((n) => v['if_' + n]).map((n) => printProps({ ...have.get(n), name: n, ip: a.ip ? (v['ip_' + n] ?? '').trim() : '', ip6: a.ip6 ? (v['ip6_' + n] ?? '').trim() : '' }));
}
/** A WireGuard peer, named the way the standard interface does. */
export const peerKey = (p: Props) => (p.type === 'external' ? p.node : `${p.node}_${p.node_iface}`);
/** Change one WireGuard interface of a node and who it talks to, leaving the node's other interfaces and peers exactly as they are. */
export function wgIface(node: { interfaces?: unknown[]; peers?: unknown[] }, name: string, set: Record<string, string> | null, peers: Props[]): { interfaces: string[]; peers: string[] } {
  const ifs = [node.interfaces ?? []].flat(), ps = [node.peers ?? []].flat();
  const old = ifs.find((x) => parseProps(x).name === name);
  const mine = ps.filter((p) => parseProps(p).iface === name);
  const interfaces = ifs.filter((x) => x !== old).map(raw);
  const keep = ps.filter((p) => !mine.includes(p)).map(raw);
  if (!set) return { interfaces, peers: keep };
  interfaces.splice(old === undefined ? interfaces.length : ifs.indexOf(old), 0, printProps({ ...(old ? parseProps(old) : {}), ...set, name }));
  const now = peers.map((p) => { const was = mine.find((m) => peerKey(parseProps(m)) === peerKey(p)); return was ? raw(was) : printProps({ type: p.type, node: p.node, node_iface: p.type === 'external' ? '' : p.node_iface, iface: name }); });
  return { interfaces, peers: [...keep, ...now] };
}

// ---- what is waiting ----------------------------------------------------------------------

export type Lists = { zones: any[]; vnets: any[]; subnets: any[]; controllers: any[]; fabrics: any[]; fabricNodes: any[]; routeMaps: any[]; prefixLists: any[] };
const NAMES: Record<keyof Lists, string[]> = {
  zones: ['zone'], vnets: ['vnet'], subnets: ['subnet', 'cidr'], controllers: ['controller'], fabrics: ['id'], fabricNodes: ['fabric_id', 'node_id'],
  routeMaps: ['route-map-id', 'order'], prefixLists: ['id'],
};
export const withNames = (l: Lists): Lists => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, v.map((x) => named(x, NAMES[k as keyof Lists]))])) as Lists;
export type Change = { kind: keyof Lists; what: string; name: string; state: State };
const KINDS: [keyof Lists, string, (x: any) => string][] = [
  ['zones', 'Zone', (x) => x.zone], ['vnets', 'Virtual network', (x) => x.vnet], ['subnets', 'Subnet', (x) => `${subnetCidr(x)}${x.vnet ? ` in ${x.vnet}` : ''}`],
  ['controllers', 'Controller', (x) => x.controller], ['fabrics', 'Fabric', (x) => x.id], ['fabricNodes', 'Fabric member', (x) => `${x.node_id} in ${x.fabric_id}`],
  ['routeMaps', 'Route map entry', (x) => `${x['route-map-id']} ${x.order}`], ['prefixLists', 'Prefix list', (x) => x.id],
];
export const changesOf = (l: Partial<Lists>): Change[] => KINDS.flatMap(([kind, what, name]) => (l[kind] ?? []).filter((x) => stateOf(x)).map((x) => ({ kind, what, name: String(name(next(x))), state: stateOf(x) })));

/** How hard to ask before applying, and what to say. `guestsOn` counts the guests attached to a virtual network. */
export function applyRisk(changes: Change[], guestsOn: (vnet: string) => number): { risky: boolean; facts: Fact[] } {
  const facts: Fact[] = [];
  let risky = false;
  for (const c of changes.filter((x) => x.kind === 'vnets' && x.state === 'deleted')) {
    const n = guestsOn(c.name);
    if (n) { risky = true; facts.push({ k: 'w', t: `${c.name} goes away, and ${n} guest${n === 1 ? '' : 's'} still use${n === 1 ? 's' : ''} it` }); }
  }
  const zones = changes.filter((x) => x.kind === 'zones' && x.state !== 'new').map((x) => x.name);
  if (zones.length) { risky = true; facts.push({ k: 'w', t: `Guests in zone ${zones.join(', ')} can lose their network for a moment, or for good if a setting is wrong` }); }
  if (changes.some((x) => ['controllers', 'fabrics', 'fabricNodes', 'routeMaps', 'prefixLists'].includes(x.kind))) {
    risky = true;
    facts.push({ k: 'w', t: 'Routing on the nodes changes. A wrong route or address can cut a node off from you and from its cluster' });
  }
  facts.push({ t: "Every node reloads its network, which also applies changes waiting on its own Network page" });
  return { risky, facts };
}

/** "10.0.0.0/24", from the subnet's ID (zone-10.0.0.0-24) if that is all there is. */
export const subnetCidr = (s: any): string => s.cidr ?? String(s.subnet ?? '').replace(/^[^-]*-/, '').replace(/-(\d+)$/, '/$1');
