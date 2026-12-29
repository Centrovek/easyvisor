// Shared firewall logic for the cluster, node and guest pages: security
// groups, aliases and IP sets, and how rules refer to them. No dialogs here;
// the forms are in firewallforms.ts.
//
// A "base" is the API path of one firewall: '/cluster/firewall',
// '/nodes/n/firewall', '/nodes/n/qemu/100/firewall', a virtual network's,
// '/cluster/sdn/vnets/v/firewall', or a security group,
// '/cluster/firewall/groups/web'. Groups exist only on the cluster; aliases
// and IP sets on the cluster and on guests. Nodes and virtual networks use the
// cluster's.
import { opt } from './api';
import type { Field, Opt, Vals } from './form.svelte';
import { LEVELS } from './nodefw';

export const CLUSTER_FW = '/cluster/firewall';
export const groupBase = (group: string) => `${CLUSTER_FW}/groups/${encodeURIComponent(group)}`;
const isGroup = (base: string) => base.startsWith(CLUSTER_FW + '/groups/');
export const isGuestFw = (base: string) => /^\/nodes\/[^/]+\/(qemu|lxc)\/\d+\/firewall$/.test(base);

/** A virtual network's firewall. It only sees traffic passing through, so its rules are all of the forwarded kind. */
export const isVnetFw = (base: string) => /^\/cluster\/sdn\/vnets\/[^/]+\/firewall$/.test(base);

/** Where a firewall's rules are. A security group's rules are at its own path. */
export const rulesPath = (base: string) => (isGroup(base) ? base : base + '/rules');
/** The firewall whose aliases and IP sets a base's rules can use. */
const refsBase = (base: string) => (isGuestFw(base) ? base : CLUSTER_FW);

// ---- names in rules -----------------------------------------------------------

/** An alias or IP set a rule can use. `ref` is what goes in the rule: 'dc/lan', '+guest/admins'. */
export type Ref = { type: 'alias' | 'ipset'; name: string; ref: string; scope?: string; comment?: string };
export type Named = { set: boolean; scope: string; name: string };

/** Aliases and IP sets the rules of this firewall can use; a guest's include the cluster's. */
export const loadRefs = async (base: string): Promise<Ref[]> => (await opt<Ref[]>(refsBase(base) + '/refs')) ?? [];

/** Take a rule's source or destination apart, if it is a name: '+dc/admins' is the cluster's IP set admins. */
export function parseRef(x: unknown): Named | null {
  const m = /^(\+?)(?:(dc|guest|sdn)\/)?([A-Za-z][\w.-]*)$/.exec(String(x ?? ''));
  return m && { set: !!m[1], scope: m[2] ?? '', name: m[3] };
}
/** A rule's source or destination in words. */
export function addrText(x: unknown): string {
  if (!x) return 'anywhere';
  const r = parseRef(x);
  return r ? `${r.set ? 'IP set' : 'alias'} ${r.name}` : String(x);
}
const scopeText = (s?: string) => (s === 'guest' ? ' (this guest)' : s === 'dc' ? ' (cluster)' : s === 'sdn' ? ' (SDN)' : '');

/** What a rule matches, in words. */
export const ruleWhat = (r: any): string => (r.macro || [/v6/.test(r.proto) && isIcmp(r.proto) ? 'ICMPv6' : r.proto?.toUpperCase(), r['icmp-type'] || r.dport].filter(Boolean).join(' ') || 'everything') + (r.sport ? ` from port ${r.sport}` : '');

// ---- parts of the rule form -------------------------------------------------------

/** The network card (guests) or interface (cluster, nodes) a rule is limited to. None for a security group: its rules get theirs where the group is used. */
export async function ifaceField(base: string, cur = '', more = false): Promise<Field[]> {
  if ((isGroup(base) || isVnetFw(base)) && !cur) return [];
  if (!isGuestFw(base)) return [{ k: 'iface', label: 'Only on interface', def: cur, placeholder: 'all', help: isGroup(base) ? 'Like net0 or vmbr0' : 'Like vmbr0', more }];
  const cfg = (await opt<any>(base.replace(/\/firewall$/, '/config'))) ?? {};
  const nets = Object.keys(cfg).filter((k) => /^net\d+$/.test(k)).sort((a, b) => +a.slice(3) - +b.slice(3));
  if (cur && !nets.includes(cur)) nets.push(cur);
  return [{ k: 'iface', label: 'Only on network card', type: 'select', def: cur, options: [['', 'all'], ...nets.map((n) => [n, n] as Opt)], more }];
}
/** Directions a rule can have. Guests' rules can't be for forwarded traffic; one that is keeps its choice. */
export const dirOptions = (base: string, cur = ''): Opt[] => isVnetFw(base) ? [['forward', 'Forwarded']] : [['in', 'Incoming'], ['out', 'Outgoing'], ...(!isGuestFw(base) || cur === 'forward' ? [['forward', 'Forwarded (nftables firewall only)'] as Opt] : [])];
/** For the Action field: Proxmox can't reject forwarded traffic, only drop it. */
export const forwardCheck = (x: string, v: Vals) => (x === 'REJECT' && v.type === 'forward' ? 'Forwarded traffic can only be allowed or blocked.' : undefined);
export const hasPorts = (proto: string) => /^(tcp|udp|udplite|sctp|dccp|6|17|33|132|136)$/i.test(proto ?? '');
export const isIcmp = (proto?: string) => /^(icmp|icmpv6|ipv6-icmp)$/.test(proto ?? '');
/** Where the traffic comes from, by port. Only protocols with ports have one, and a service brings its own ports. */
export const sportField = (cur = '', more = false): Field => ({ k: 'sport', label: 'Source port', def: cur, placeholder: 'any', help: 'The sender\'s port, rarely needed', more, show: (v) => !v.macro && hasPorts(v.proto) });
export const LOG_LEVELS: Opt[] = LEVELS.map((l) => [l, l === 'nolog' ? 'off' : l]);
/** How a match is written to the firewall log. The level only labels the line. */
export const logField = (cur?: string, more = false): Field => ({ k: 'log', label: 'Log matches as', type: 'select', def: cur || 'nolog', options: LOG_LEVELS, more });

// ---- picking an address, alias or IP set in a form ------------------------------

const TYPED = '=typed';
/** Choices for a rule's From or To. A name the rule uses now is always listed, even if it's gone, so saving never drops it. */
export function addrOptions(cur: string, refs: Ref[], any?: string): Opt[] {
  const out: Opt[] = [...(any ? [['', any] as Opt] : []), [TYPED, 'an address or network…']];
  const named = parseRef(cur);
  if (named && !refs.some((r) => r.ref === cur)) {
    const known = refs.some((r) => (r.type === 'ipset') === named.set && r.name === named.name && (!named.scope || !r.scope || r.scope === named.scope));
    out.push([cur, `${addrText(cur)}${known || !refs.length ? '' : ' (not found)'}`]);
  }
  for (const t of ['alias', 'ipset'] as const)
    for (const r of refs.filter((x) => x.type === t)) out.push([r.ref, `${t === 'alias' ? 'Alias' : 'IP set'} ${r.name}${scopeText(r.scope)}`]);
  return out;
}
/** The two fields for one address: a list, and a box for typing an address. `any` is the empty choice; without it one is needed. */
export function addrFields(k: string, label: string, cur: string, refs: Ref[], o: { any?: string; more?: boolean; placeholder?: string } = {}): Field[] {
  const typed = !!cur && !parseRef(cur) && !refs.some((r) => r.ref === cur);
  return [
    { k, label, type: 'select', def: typed || (!cur && !o.any) ? TYPED : cur, options: addrOptions(cur, refs, o.any), more: o.more },
    { k: k + '_ip', label: `${label}: address`, def: typed ? cur : '', req: true, more: o.more, show: (v) => v[k] === TYPED, placeholder: o.placeholder ?? '192.0.2.0/24',
      check: (x) => (x === cur || /^[0-9a-f:.,/\s-]+$/i.test(x) ? undefined : 'An IP address or network. Aliases and IP sets are in the list.') },
  ];
}
export const addrValue = (v: Vals, k: string) => (v[k] === TYPED ? (v[k + '_ip'] ?? '').replace(/\s/g, '') : v[k] ?? '');

// ---- names -----------------------------------------------------------------------

export const nameCheck = (max: number) => (x: string) =>
  !/^[A-Za-z][A-Za-z0-9_-]+$/.test(x) ? 'At least 2 characters: letters, digits, - and _, starting with a letter.' : x.length > max ? `At most ${max} characters.` : undefined;

// ---- what uses a group, alias or IP set -------------------------------------------

/** One firewall's rules, and its IP sets' members where those were asked for. */
/** `node` or `vmid` says whose it is, to show its name with a status dot. */
export type Source = { label: string; base: string; node?: string; vmid?: number };
export type Place = Source & { rules: any[]; sets?: { name: string; members: any[] }[] };
export type Target = { kind: 'group' | 'alias' | 'ipset'; name: string; base: string };

/** Does this rule address or IP set member mean the target? A name without a scope counts as a possible use. */
function means(x: unknown, t: Target): boolean {
  const r = parseRef(x);
  if (!r || r.set !== (t.kind === 'ipset') || r.name.toLowerCase() !== t.name.toLowerCase()) return false;
  return !r.scope || r.scope === (isGuestFw(t.base) ? 'guest' : 'dc');
}
/** The security groups these rules use, in a fixed order. */
export const groupsUsed = (rules: { type: string; action: string }[]) => [...new Set(rules.filter((r) => r.type === 'group').map((r) => r.action))].sort();
/** Their rules by name. A group that couldn't be read is missing. */
export async function readGroups(names: string[]): Promise<Record<string, any[]>> {
  const l = await Promise.all(names.map(async (g) => [g, await opt<any[]>(groupBase(g))] as const));
  return Object.fromEntries(l.filter(([, r]) => r)) as Record<string, any[]>;
}
/** The places with a rule that inserts this security group. */
export const groupUsers = (places: Place[], group: string) => places.filter((p) => p.rules.some((r) => r.type === 'group' && r.action === group));
/** The places that use the target, in words. */
export function usesOf(places: Place[], t: Target): string[] {
  const out: string[] = [];
  for (const p of places) {
    if (isGuestFw(t.base) && p.base !== t.base) continue;
    if (p.rules.some((r) => (t.kind === 'group' ? r.type === 'group' && r.action === t.name : means(r.source, t) || means(r.dest, t)))) out.push(p.label);
    if (t.kind === 'alias') for (const s of p.sets ?? []) if (s.members.some((m) => means(m.cidr, t))) out.push(`IP set ${s.name}${isGuestFw(p.base) ? ` of ${p.label}` : ''}`);
  }
  return out;
}

/** Read the rules at these places. `missed` lists the ones that couldn't be read (a node that's off, no permission). */
export async function readPlaces(list: Source[], withSets = false): Promise<{ places: Place[]; missed: string[] }> {
  const places: Place[] = [], missed: string[] = [];
  await Promise.all(list.map(async (src) => {
    const { label, base } = src;
    const canHaveSets = withSets && (base === CLUSTER_FW || isGuestFw(base));
    const [rules, sets] = await Promise.all([opt<any[]>(rulesPath(base)), canHaveSets ? opt<any[]>(base + '/ipset') : []]);
    const full = await Promise.all((sets ?? []).map(async (s) => ({ name: s.name as string, members: await opt<any[]>(`${base}/ipset/${encodeURIComponent(s.name)}`) })));
    if (!rules || !sets || full.some((s) => !s.members)) missed.push(label);
    places.push({ ...src, rules: rules ?? [], sets: full.map((s) => ({ name: s.name, members: s.members ?? [] })) });
  }));
  const order = (l: string) => list.findIndex((x) => x.label === l);
  return { places: places.sort((a, b) => order(a.label) - order(b.label)), missed: missed.sort((a, b) => order(a) - order(b)) };
}
