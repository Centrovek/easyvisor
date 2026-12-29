// The rules behind a node's Network, DNS and hosts pages: which settings an
// interface has, what an edit sends, and whether applying the waiting changes
// could cut the node off. No API calls here, so all of it can be tested.
import type { Fact } from './confirm.svelte';
import type { Vals } from './form.svelte';

export type Iface = Record<string, any> & { iface: string; type: string };

export const TYPES: Record<string, string> = {
  eth: 'Network port', bridge: 'Bridge', bond: 'Bond', vlan: 'VLAN',
  OVSBridge: 'OVS bridge', OVSBond: 'OVS bond', OVSIntPort: 'OVS internal port', OVSPort: 'OVS port',
};
export const CREATABLE = ['bridge', 'bond', 'vlan', 'OVSBridge', 'OVSBond', 'OVSIntPort'];

export const words = (s: unknown) => String(s ?? '').split(/[\s,;]+/).filter(Boolean);

// ---- checks ---------------------------------------------------------------------

export const isIp4 = (x: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(x) && x.split('.').every((n) => +n <= 255);
export const isIp6 = (x: string) => {
  if (!/^[0-9a-f:.]+$/i.test(x) || !x.includes(':')) return false;
  try { new URL(`http://[${x}]/`); return true; } catch { return false; }
};
const cidr = (ok: (x: string) => boolean, max: number, eg: string) => (x: string) => {
  const m = /^([^/]+)\/(\d{1,3})$/.exec(x.trim());
  return m && ok(m[1]) && +m[2] >= 1 && +m[2] <= max ? undefined : `An address with its prefix, like ${eg}.`;
};
export const cidr4Check = cidr(isIp4, 32, '10.0.0.10/24');
export const cidr6Check = cidr(isIp6, 128, 'fd00::10/64');

/** Is this a usable name for a new interface of this type? */
export function nameCheck(type: string, name: string, taken: string[]): string | undefined {
  if (taken.includes(name)) return `${name} already exists.`;
  if (name.length > 15) return 'At most 15 characters.';
  if (/bond/i.test(type) && !/^bond\d{1,4}$/.test(name)) return 'Bonds are named bond0 to bond9999.';
  if (type === 'vlan' && /\./.test(name)) {
    const m = /^([A-Za-z][A-Za-z0-9_]*)\.(\d+)$/.exec(name);
    return m && +m[2] >= 1 && +m[2] <= 4094 ? undefined : 'An interface, a dot and a VLAN tag, like eno1.50.';
  }
  return /^[A-Za-z][A-Za-z0-9_]+$/.test(name) ? undefined : 'Letters, digits and _ only, starting with a letter.';
}

/** How a VLAN's name decides what else it needs: eno1.50 says it all, vlan50 lacks the device, other names lack both. */
export const vlanKind = (name: string): 'full' | 'tagged' | 'free' => (/\.\d+$/.test(name) ? 'full' : /^vlan\d+$/.test(name) ? 'tagged' : 'free');

export const needsPrimary = (mode: string) => mode === 'active-backup';
export const needsHash = (mode: string) => mode === 'balance-xor' || mode === '802.3ad';

// ---- what an edit sends -------------------------------------------------------------

/** The settings the form manages for this interface. Everything else it has is left as it is. */
export function keysOf(type: string, name: string): string[] {
  const addr = type === 'OVSBond' || type === 'OVSPort' ? [] : ['cidr', 'gateway', 'cidr6', 'gateway6'];
  const own: Record<string, string[]> = {
    bridge: ['bridge_ports', 'bridge_vlan_aware', 'bridge_vids'],
    bond: ['slaves', 'bond_mode', 'bond-primary', 'bond_xmit_hash_policy'],
    vlan: { full: [], tagged: ['vlan-raw-device'], free: ['vlan-raw-device', 'vlan-id'] }[vlanKind(name)],
    OVSBridge: ['ovs_ports', 'ovs_options'],
    OVSBond: ['ovs_bonds', 'bond_mode', 'ovs_bridge', 'ovs_tag', 'ovs_options'],
    OVSIntPort: ['ovs_bridge', 'ovs_tag', 'ovs_options'],
    OVSPort: ['ovs_bridge', 'ovs_tag', 'ovs_options'],
  };
  return [...addr, ...(own[type] ?? []), 'mtu', 'comments'];
}
export const hasAutostart = (type: string) => !['OVSBond', 'OVSIntPort', 'OVSPort'].includes(type);

const LISTS = ['bridge_ports', 'slaves', 'ovs_ports', 'ovs_bonds'];
const norm = (k: string, x: unknown) => (LISTS.includes(k) ? words(x).join(' ') : k === 'bridge_vlan_aware' ? (x && x !== '0' ? '1' : '') : String(x ?? '').trim());

/**
 * The parameters that turn `old` (or nothing) into what the form says. Every
 * filled setting is sent, changed or not: Proxmox works out from each request
 * whether the interface has an address at all. Emptied ones go in `delete`.
 */
export function ifaceParams(type: string, name: string, v: Vals, old?: Iface): Record<string, string | number> {
  const out: Record<string, string | number> = { type };
  const del: string[] = [];
  for (const k of keysOf(type, name)) {
    const x = norm(k, v[k]);
    if (x) out[k] = x;
    else if (old && norm(k, old[k])) del.push(k);
  }
  if (hasAutostart(type)) out.autostart = v.autostart ? 1 : 0;
  if (del.length) out.delete = del.join(',');
  return out;
}

/** The interface's settings as one string, to notice that someone else changed it meanwhile. */
export const fingerprint = (i: Iface | undefined) => (i ? JSON.stringify([i.type, i.autostart ? 1 : 0, ...keysOf(i.type, i.iface).map((k) => norm(k, i[k]))]) : '');

// ---- could applying cut the node off? ----------------------------------------------

/** The interfaces this one runs on: a bridge's ports, a bond's members, a VLAN's device. */
export const under = (i: Iface): string[] => [
  ...words(i.bridge_ports), ...words(i.slaves), ...words(i.ovs_ports), ...words(i.ovs_bonds), ...words(i.ovs_bridge),
  ...words(i['vlan-raw-device']), ...(/\.\d+$/.test(i.iface) ? [i.iface.replace(/\.\d+$/, '')] : []),
];

const bare = (x: unknown) => String(x ?? '').split('/')[0].toLowerCase();
export const hasIp = (i: Iface, ip: string) => [i.address, i.cidr, i.address6, i.cidr6].some((a) => a && bare(a) === ip.toLowerCase());

/** The interfaces the node is reached through: those with one of its addresses or a gateway, and all they run on. */
export function lifeline(net: Iface[], ips: string[]): Set<string> {
  const by = new Map(net.map((i) => [i.iface, i]));
  const out = new Set<string>();
  const add = (n: string) => { if (out.has(n)) return; out.add(n); const i = by.get(n); if (i) under(i).forEach(add); };
  for (const i of net) if (i.gateway || i.gateway6 || ips.some((ip) => hasIp(i, ip))) add(i.iface);
  return out;
}

/** Which interfaces a diff of /etc/network/interfaces changes; `unsure` when a changed line can't be placed. */
export function touched(diff: string): { ifaces: string[]; unsure: boolean } {
  const s = new Set<string>();
  let cur: string | null = null, unsure = false;
  for (const l of diff.split('\n')) {
    if (/^(---|\+\+\+) /.test(l)) continue;
    if (l.startsWith('@@')) { cur = null; continue; }
    const mark = l[0], t = l.slice(1).trim();
    if (!t) continue;
    const m = /^(?:auto|iface|allow-\S+)\s+(\S+)/.exec(t);
    if (m) cur = m[1];
    else if (/^(source|source-directory|mapping)\s/.test(t)) cur = null; // belongs to no interface
    if (mark !== '+' && mark !== '-') continue;
    // Comments outside an interface (Proxmox adds a block at the top) change nothing.
    if (cur) s.add(cur); else if (!t.startsWith('#')) unsure = true;
  }
  return { ifaces: [...s], unsure };
}

export type ApplyInfo = { node: string; net: Iface[]; diff: string; ips: string[]; clustered: boolean; guestsOn: (bridge: string) => number };
/** What to say, and how hard to ask, before applying a node's waiting network changes. */
export function applyRisk({ net, diff, ips, clustered, guestsOn }: ApplyInfo): { risky: boolean; facts: Fact[] } {
  const { ifaces, unsure } = touched(diff);
  const names = new Set(net.map((i) => i.iface));
  const key = lifeline(net, ips);
  const gone = ifaces.filter((n) => !names.has(n));
  const lost = ips.filter((ip) => !net.some((i) => hasIp(i, ip)));
  const facts: Fact[] = [];
  if (ifaces.length) facts.push({ t: `Changes ${ifaces.join(', ')}` });
  for (const ip of lost) facts.push({ k: 'b', t: `The new settings no longer include ${ip}, the address this node is reached at` });
  if (lost.length && clustered) facts.push({ k: 'b', t: 'The cluster still expects the old address, so this node can drop out of it' });
  if (!net.some((i) => i.gateway || i.gateway6)) facts.push({ k: 'w', t: 'No gateway: the node can only reach its own networks' });
  for (const i of net) {
    if (!key.has(i.iface)) continue;
    if (hasAutostart(i.type) && !i.autostart && (i.cidr || i.cidr6) && ips.some((ip) => hasIp(i, ip))) facts.push({ k: 'b', t: `${i.iface} has the node's address but isn't set to start at boot` });
    if (i.type === 'bridge' && !words(i.bridge_ports).length && ips.some((ip) => hasIp(i, ip))) facts.push({ k: 'b', t: `${i.iface} has the node's address but no port, so nothing outside can reach it` });
  }
  const hit = ifaces.filter((n) => key.has(n));
  if (hit.length) facts.push({ k: 'w', t: `The node is reached through ${hit.join(', ')}` });
  if (gone.length) facts.push({ k: 'w', t: `Removes ${gone.join(', ')}` });
  const guests = ifaces.reduce((n, b) => n + guestsOn(b), 0);
  if (guests) facts.push({ k: 'w', t: `${guests} guest${guests === 1 ? ' is' : 's are'} on the changed bridges and may lose the network for a moment` });
  const risky = unsure || !ifaces.length || !!hit.length || !!gone.length || !!lost.length || facts.some((f) => f.k === 'b');
  if (risky) facts.push({ k: 'w', t: 'Proxmox doesn\'t undo this by itself. If the node can\'t be reached afterwards, fix /etc/network/interfaces at its own screen and keyboard' });
  return { risky, facts };
}

// ---- hosts file -----------------------------------------------------------------------

/** Problems in a hosts file that would hurt the node itself: Proxmox looks its own name up there. */
export function hostsProblems(text: string, node: string, ip?: string): Fact[] {
  const facts: Fact[] = [];
  const mine: string[] = [];
  text.split('\n').forEach((raw, n) => {
    const [addr, ...names] = raw.replace(/#.*/, '').trim().split(/\s+/);
    if (!addr) return;
    if (!isIp4(addr) && !isIp6(addr.replace(/%.*/, ''))) facts.push({ k: 'w', t: `Line ${n + 1} doesn't start with an IP address` });
    else if (!names.length) facts.push({ k: 'w', t: `Line ${n + 1} has an address but no name` });
    if (names.includes(node)) mine.push(addr);
  });
  if (!mine.length) facts.push({ k: 'b', t: `No line for ${node} itself. Proxmox needs one to find its own address` });
  else if (mine.every((a) => a.startsWith('127.') || a === '::1')) facts.push({ k: 'b', t: `${node} points to ${mine[0]}, an address only the node itself can use` });
  else if (ip && !mine.some((a) => a.toLowerCase() === ip.toLowerCase())) facts.push({ k: 'w', t: `${node} points to ${mine.join(', ')}, but the node is at ${ip}` });
  return facts;
}
