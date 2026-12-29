// What the firewall diagrams show: a firewall's rules as lanes, in the order
// Proxmox reads them, and the same in sentences. No API calls, so it can be
// tested; FwPicture.svelte draws it.
//
// As Proxmox does it (PVE/Firewall.pm): the first rule that matches decides; a
// security group's rules stand where the group is used, on the group's network
// card if it names one; what no rule matches follows the default policy.
import type { Rule } from './nodefw';
import { addrText, ruleWhat } from './firewall';

export type Dir = 'in' | 'out' | 'forward';
export type Lane = {
  key: string; dir: Dir;
  /** Its place in the whole list, both directions together. */ seq: number;
  /** The rule itself: from a group, with the group's network card. */ match?: Rule;
  /** null: a security group that couldn't be read, so nobody knows. */
  allow: boolean | null;
  /** Told it was refused, not silently dropped. */ reject?: boolean;
  /** Traffic the lane is about: a service, protocol and port, or everything. */ what: string;
  from: string; to: string; iface?: string; note?: string;
  /** Matches all traffic. */ all?: boolean; /** `to` is anywhere. */ toAny?: boolean; /** `from` is anywhere. */ fromAny?: boolean;
  /** The rule of this firewall behind it: for a lane from a group, the rule that uses the group. */ rule?: Rule;
  /** The security group it comes from. */ group?: string;
  /** From the cluster's rules, which are read after a node's own. */ cluster?: boolean;
  /** Turned off, so it does nothing. */ off?: boolean;
  /** An earlier rule already decides about all of this. */ never?: boolean;
  /** What no rule matches. */ rest?: boolean;
  /** Always there, not a rule: Proxmox's own exceptions. */ builtin?: boolean;
};
export type Groups = Record<string, Rule[]>;
export type Policy = Partial<Record<Dir, string>>;
export type Drawing = {
  rules: Rule[];
  /** The cluster's rules, read after a node's own. */ after?: Rule[];
  groups?: Groups;
  /** What happens to the rest; a direction without one gets no lane for it (security groups). */ policy?: Policy;
  /** On a node, the management network still gets in before the default policy. */ management?: boolean;
};

const MATCH = ['macro', 'proto', 'dport', 'sport', 'icmp-type', 'iface', 'source', 'dest'] as const;
/** Does rule `a` surely match everything `b` does? Only says yes when each condition is the same or absent. */
export const includes = (a: Partial<Rule>, b: Partial<Rule>) => MATCH.every((k) => !a[k] || a[k] === b[k]);

/** Every lane of a firewall, by direction. */
export function lanesOf(d: Drawing): Record<Dir, Lane[]> {
  const out: Record<Dir, Lane[]> = { in: [], out: [], forward: [] };
  const seen: Record<Dir, Rule[]> = { in: [], out: [], forward: [] };
  let seq = 0;
  const add = (r: Rule, own: Rule, key: string, more: Partial<Lane>) => {
    const dir = r.type as Dir;
    if (!out[dir]) return;
    const off = !r.enable || !own.enable;
    const never = !off && seen[dir].some((x) => includes(x, r));
    out[dir].push({ key, dir, seq: seq++, match: r, allow: r.action === 'ACCEPT', reject: r.action === 'REJECT', what: ruleWhat(r), from: addrText(r.source), to: addrText(r.dest), iface: r.iface, note: r.comment, all: includes(r, {}), fromAny: !r.source, toAny: !r.dest, rule: own, off, never, ...more });
    if (!off) seen[dir].push(r);
  };
  const place = (list: Rule[], cluster: boolean) => list.forEach((r) => {
    const key = `${cluster ? 'c' : 'r'}${r.pos}`;
    if (r.type !== 'group') return add(r, r, key, { cluster });
    const inside = d.groups?.[r.action];
    if (inside?.length) return inside.forEach((g) => add({ ...g, iface: r.iface ?? g.iface }, r, `${key}/${g.pos}`, { cluster, group: r.action }));
    // empty or unread: still there, so it can be changed
    const l: Lane = { key, dir: 'in', seq: seq++, allow: null, what: inside ? 'no rules in it yet' : "its rules couldn't be read", from: '', to: '', iface: r.iface, note: r.comment, rule: r, group: r.action, cluster, off: !r.enable, never: !!inside };
    out.in.push(l);
  });
  place(d.rules, false);
  place(d.after ?? [], true);
  for (const dir of ['in', 'out', 'forward'] as const) {
    const p = d.policy?.[dir];
    // A rule for everything leaves nothing for the default.
    if (!p || seen[dir].some((x) => includes(x, {}))) continue;
    if (dir === 'in' && d.management && p !== 'ACCEPT') out.in.push({ key: 'management', dir, seq: seq++, allow: true, builtin: true, what: 'web interface, SSH, consoles', from: 'management network', to: 'anywhere' });
    out[dir].push({ key: 'rest-' + dir, dir, seq: seq++, rest: true, allow: p === 'ACCEPT', reject: p === 'REJECT', what: 'everything', from: 'everything else', to: 'everything else' });
  }
  return out;
}

// ---- the same in sentences ----------------------------------------------------------

const MANY = 4;
const some = (l: string[]) => (l.length > MANY ? `${l.slice(0, MANY).join(', ')} and ${l.length - MANY} more` : l.join(', '));
/** One lane in a list: "SSH from alias lan". */
const said = (l: Lane) => {
  const where = l.dir === 'in' ? `${l.what} from ${l.from}` : l.toAny ? l.what : `${l.what} to ${l.to}`;
  return l.iface ? `${where} (${l.iface})` : where;
};
const working = (lanes: Lane[]) => lanes.filter((l) => !l.off && !l.never && !l.builtin && l.allow !== null);

/** What a direction comes down to: whether the rest passes, what differs from that, and what an earlier rule takes out of those again. */
export function sumUp(lanes: Lane[]): { rest: boolean; other: Lane[]; first: Lane[] } | null {
  const l = working(lanes), last = l.at(-1);
  if (!last || !(last.rest || last.all)) return null;
  const rules = l.slice(0, -1), rest = !!last.allow;
  const other = rules.filter((x) => x.allow !== rest), end = other.length ? rules.lastIndexOf(other.at(-1)!) : -1;
  return { rest, other, first: rules.slice(0, end).filter((x) => x.allow === rest) };
}

/** A guest's or node's firewall in a few plain sentences. */
export function inWords(p: Record<Dir, Lane[]>): string[] {
  const out: string[] = [];
  const i = sumUp(p.in), o = sumUp(p.out);
  if (i) {
    const l = some(i.other.map(said)), f = some(i.first.map(said));
    if (i.rest) out.push(l ? `Anything can come in, except: ${l}.` : 'Anything can come in.');
    else out.push(l ? `Only this can come in: ${l}.` : p.in.some((x) => x.builtin) ? 'Nothing can come in, except from the management network.' : 'Nothing can come in.');
    if (f) out.push(i.rest ? `Still let in, by an earlier rule: ${f}.` : `Blocked before that, by an earlier rule: ${f}.`);
  }
  if (o) {
    const l = some(o.other.map(said)), f = some(o.first.map(said));
    if (o.rest) out.push(l ? `Anything can go out, except: ${l}.` : 'Anything can go out.');
    else out.push(l ? `Only this can go out: ${l}.` : 'Nothing can go out.');
    if (f) out.push(o.rest ? `Still let out, by an earlier rule: ${f}.` : `Blocked on the way out, by an earlier rule: ${f}.`);
  }
  const unread = [...new Set([...p.in, ...p.out].filter((x) => x.allow === null && !x.never && !x.off).map((x) => x.group!))];
  if (unread.length) out.push(`This leaves out security group ${unread.join(', ')}, which couldn't be read.`);
  return out;
}

/** All directions in one list, in the order Proxmox reads them. */
export const oneList = (p: Record<Dir, Lane[]>): Lane[] => [...p.in, ...p.out, ...p.forward].sort((a, b) => a.seq - b.seq);

/** How far, in rules, the neighbour of a lane's rule is in the same column or list, so one press moves it past a rule you can see. 0: it is the first or last. */
export function stepTo(lanes: Lane[], pos: number, dir: -1 | 1): number {
  const all = [...new Set(lanes.filter((l) => l.rule && !l.cluster).map((l) => l.rule!.pos))];
  const next = all[all.indexOf(pos) + dir];
  return next === undefined ? 0 : next - pos;
}

// ---- the whole cluster --------------------------------------------------------------

/** 'closed': only what rules allow gets in. 'part': on, but something passes by. 'open': nothing is filtered. */
export type Guarded = 'closed' | 'part' | 'open' | 'unknown';
export type NetCard = { id: string; on: boolean };

/** The network cards of a guest, and whether the firewall covers each. */
export const cardsOf = (cfg: any): NetCard[] => Object.keys(cfg ?? {}).filter((k) => /^net\d+$/.test(k)).sort((a, b) => +a.slice(3) - +b.slice(3))
  .map((id) => ({ id, on: /(^|,)firewall=1(,|$)/.test(String(cfg[id])) }));

/** How well a guest's own firewall guards it once the cluster's is on. */
export function guestGuard(opts: any, cards: NetCard[] | null): { state: Guarded; why: string } {
  if (!opts) return { state: 'unknown', why: "Its firewall couldn't be read" };
  if (!Number(opts.enable)) return { state: 'open', why: 'Its firewall is off' };
  if (!cards) return { state: 'unknown', why: "Its network cards couldn't be read" };
  const bare = cards.filter((c) => !c.on);
  if (cards.length && bare.length === cards.length) return { state: 'open', why: 'Its firewall is on, but not on any of its network cards' };
  if (bare.length) return { state: 'part', why: `Not filtered on ${bare.map((c) => c.id).join(', ')}` };
  if ((opts.policy_in ?? 'DROP') === 'ACCEPT') return { state: 'part', why: 'Lets in everything no rule blocks' };
  return { state: 'closed', why: 'Only what its rules allow gets in' };
}

/** Who can reach a port of the hypervisors, one word for all of them: 'mixed' when they differ. */
export type Reach = 'all' | 'some' | 'network' | 'nobody' | 'mixed';
/** `state` is portState()'s; without a rule the default policy decides, and Proxmox lets the management network in. */
export const reachOf = (state: 'open' | 'some' | 'blocked' | 'default', policyIn: string | undefined, source?: string): Reach =>
  state === 'open' ? 'all' : state === 'some' ? 'some' : state === 'blocked' ? (source ? 'some' : 'nobody') : (policyIn ?? 'DROP') === 'ACCEPT' ? 'all' : 'network';
export const sameReach = (l: Reach[]): Reach => (l.every((x) => x === l[0]) ? l[0] ?? 'all' : 'mixed');
