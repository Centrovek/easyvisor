// Reading what Ceph reports, and deciding what may safely be done to it.
// Pure, so it can be tested. The calls are in ceph.ts, the forms in cephforms.ts.
import type { Fact } from './confirm.svelte';
import { osds as osdsOn } from './diskrules';
import { size } from './format';

type Row = Record<string, any>;
export type Osd = Row & { id: number; name: string; host: string; up: boolean; isIn: boolean };
export type Host = { name: string; osds: Osd[] };

const yes = (x: unknown) => !!x && x !== '0';

/** The nodes in the OSD tree with their OSDs, however deep the map nests them (racks, rooms). */
export function hostsOf(tree: Row | null | undefined): Host[] {
  const out = new Map<string, Host>();
  const walk = (n: Row, host: string) => {
    const h = n.type === 'host' ? String(n.name) : host;
    if (n.type === 'host' && !out.has(h)) out.set(h, { name: h, osds: [] });
    if (n.type === 'osd') {
      const name = String(n.host ?? h), id = Number(n.id);
      if (!out.has(name)) out.set(name, { name, osds: [] });
      const at = out.get(name)!;
      if (!at.osds.some((o) => o.id === id)) at.osds.push({ ...n, id, name: String(n.name ?? 'osd.' + id), host: name, up: n.status === 'up', isIn: yes(n.in) });
    }
    (n.children ?? []).forEach((c: Row) => walk(c, h));
  };
  if (tree?.root) walk(tree.root, '');
  for (const h of out.values()) h.osds.sort((a, b) => a.id - b.id);
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** An OSD known from other places than Ceph's own list. `up` is null when nothing says whether it runs. */
export type Found = { id: number; name: string; host: string; cls: string; up: boolean | null };
/**
 * The OSDs when Ceph's own list can't be read: each node knows which of its disks hold one, and
 * Ceph's status (if there is one) names those that are down. Enough to start one that is stopped.
 */
export function foundOsds(disks: Record<string, Row[] | null>, status: Row | null): Found[] {
  const out = new Map<number, Found>();
  const add = (id: number, host: string, cls = '') => { if (!out.has(id)) out.set(id, { id, name: `osd.${id}`, host, cls, up: null }); return out.get(id)!; };
  for (const [host, l] of Object.entries(disks)) for (const d of l ?? []) for (const id of osdsOn(d)) add(Number(id), host, ['ssd', 'hdd', 'nvme'].includes(d.type) ? d.type : '');
  let down = 0;
  for (const d of (status?.health?.checks?.OSD_DOWN?.detail ?? []) as Row[]) {
    const m = String(d.message).match(/^osd\.(\d+) \((?:.*,)?host=([^,)]+).*\) is down/);
    if (m) { add(Number(m[1]), m[2]).up = false; down++; }
  }
  // Ceph names only the ones that are down and in use, so the rest run only if the numbers agree
  const map = status?.osdmap?.osdmap ?? status?.osdmap;
  if (map?.num_osds > 0 && map.num_osds - map.num_up_osds === down) for (const o of out.values()) o.up ??= true;
  return [...out.values()].sort((a, b) => a.host.localeCompare(b.host, undefined, { numeric: true }) || a.id - b.id);
}

/** Why a node couldn't answer for Ceph, from Proxmox's own words. */
export type NodeState = 'ok' | 'missing' | 'uninit' | 'down' | 'error';
export function stateOf(error: string): NodeState {
  if (/not installed/i.test(error)) return 'missing';
  if (/not (fully )?(initialized|configured)/i.test(error)) return 'uninit';
  if (/rados|timed? ?out|got timeout/i.test(error)) return 'down';
  return 'error';
}

// ---- placement groups ------------------------------------------------------------------------------

export type Pgs = { total: number; clean: number; moving: number; short: number; lost: number; full: boolean; known: boolean; /** Of the lost ones, those that Ceph is just sorting out. */ passing?: number };
/** `moving`: being copied. `short`: with a copy missing. `lost`: can't be used now, so guests wait on them. */
export function pgsOf(status: Row | null | undefined): Pgs {
  const p: Pgs = { total: 0, clean: 0, moving: 0, short: 0, lost: 0, full: false, known: Array.isArray(status?.pgmap?.pgs_by_state) };
  for (const s of (status?.pgmap?.pgs_by_state ?? []) as Row[]) {
    const n = Number(s.count) || 0, parts = String(s.state_name).split('+');
    p.total += n;
    if (parts.includes('clean')) p.clean += n;
    if (parts.some((x) => /^(backfill|recover)/.test(x))) p.moving += n;
    if (parts.some((x) => x === 'degraded' || x === 'undersized')) p.short += n;
    if (!parts.includes('active') || parts.includes('stale')) {
      p.lost += n;
      if (parts.some((x) => /^(peering|activating|creating|unknown)$/.test(x)) && !parts.some((x) => /^(down|incomplete|stale)$/.test(x))) p.passing = (p.passing ?? 0) + n;
    }
    if (parts.some((x) => /toofull/.test(x))) p.full = true;
  }
  return p;
}
const pgWord = (n: number) => `${n} placement group${n === 1 ? '' : 's'}`;

// ---- taking an OSD away -------------------------------------------------------------------------------

/** Ceph starts warning at 85% full, and stops copying to a disk at 90%. */
const NEARFULL = 0.85;
/**
 * Where an OSD's data can go once it is out.
 * `none`: no other disk may hold these copies, so they stay missing. `tight`: the others would get too full.
 * `byClass`: a pool on it keeps to one kind of disk (see `keepsToClass`).
 */
export function roomWithout(osd: Osd, hosts: Host[], copies: number, byClass: boolean): 'ok' | 'tight' | 'none' {
  const fits = (o: Osd) => o.isIn && (!byClass || (o.device_class ?? '') === (osd.device_class ?? ''));
  const usable = (o: Osd) => o.id !== osd.id && o.up && fits(o);
  const holding = hosts.filter((h) => h.osds.some(fits));
  // With no node to spare, every node keeps a copy of everything, so this one's data must stay on this node.
  const from = holding.length <= copies ? holding.filter((h) => h.name === osd.host) : holding;
  const others = from.flatMap((h) => h.osds).filter(usable);
  if (!others.length) return Number(osd.bytes_used) > 0 ? 'none' : 'ok';
  const room = others.reduce((a, o) => a + Math.max(0, (Number(o.total_space) || 0) * NEARFULL - (Number(o.bytes_used) || 0)), 0);
  return room >= (Number(osd.bytes_used) || 0) ? 'ok' : 'tight';
}

/** The kinds of disk each placement rule keeps to, from Ceph's data map as text. Empty: it takes any disk. */
export function ruleClasses(crush: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [, name, body] of crush.matchAll(/^rule (\S+) \{([^}]*)\}/gm)) out[name] = [...body.matchAll(/^\s*step take \S+ class (\S+)/gm)].map((m) => m[1]);
  return out;
}
/** Whether a pool that may be on this OSD keeps to its kind of disk. Assumed so when a pool's rule isn't known. */
export const keepsToClass = (osd: Osd, pools: Row[] | null, rules: Record<string, string[]>) =>
  !pools || pools.some((p) => { const c = rules[p.crush_rule_name]; return !c || c.includes(osd.device_class); });

/** Placement rules that may put two copies on one node. */
export const rulesPerDisk = (crush: string): string[] => [...crush.matchAll(/^rule (\S+) \{([^}]*)\}/gm)].filter(([, , body]) => /step choose(leaf)? \S+ -?\d+ type osd/.test(body) && !/type (host|rack|room|datacenter|chassis|row|pdu|pod|zone|region)/.test(body)).map(([, name]) => name);
/**
 * Why the other nodes can't take over everything that a node's OSDs hold, or ''.
 * Only an estimate, made before anything moves: whether it worked is for Ceph to say.
 */
export function absorbBlock(node: string, hosts: Host[], pools: Row[], crush: string): string {
  const mine = hosts.find((h) => h.name === node)?.osds ?? [];
  if (!mine.length) return '';
  const classes = ruleClasses(crush), loose = rulesPerDisk(crush), size = (p: Row) => Number(p.size) || 3;
  const others = hosts.filter((h) => h.name !== node).map((h) => ({ ...h, osds: h.osds.filter((o) => o.up && o.isIn) }));
  // one group per kind of disk, unless a pool takes any kind
  const any = pools.some((p) => !classes[p.crush_rule_name]?.length);
  for (const cls of any ? [''] : [...new Set(pools.flatMap((p) => classes[p.crush_rule_name]))]) {
    const fits = (o: Osd) => !cls || o.device_class === cls, left = others.map((h) => h.osds.filter(fits)).filter((l) => l.length);
    if (!mine.some(fits)) continue;
    let stored = 0, share = 0;
    for (const p of pools.filter((x) => !cls || classes[x.crush_rule_name].includes(cls))) {
      const per = loose.includes(p.crush_rule_name), have = per ? left.flat().length : left.length;
      if (have < size(p)) return per ? `Pool ${p.pool_name} keeps ${size(p)} copies or parts, and only ${have} other suitable disks are left for them` : `Pool ${p.pool_name} keeps ${size(p)} copies or parts, each on another node, and only ${have === 1 ? '1 other node has' : `${have} other nodes have`} suitable disks for them`;
      const used = Number(p.bytes_used) || 0;
      stored += used; share += per ? used : used / size(p);
    }
    const sum = (l: Osd[], f: (o: Osd) => number) => l.reduce((a, o) => a + f(o), 0), used = sum([...mine, ...others.flatMap((h) => h.osds)].filter(fits), (o) => Number(o.bytes_used) || 0);
    // no node holds more than one copy of anything, so a big disk alone doesn't help
    const most = stored ? used * (share / stored) : used, room = left.reduce((a, l) => a + Math.min(most, sum(l, (o) => (Number(o.total_space) || 0) * NEARFULL)), 0);
    if (room < used * 0.999) return 'The disks of the other nodes would get too full';
  }
  return '';
}

export type Safety = { safe: boolean; status?: string } | null;
export type Plan = { block: string } | { facts: Fact[] };
/**
 * Whether an OSD may be destroyed now. `destroy` and `stop` are Ceph's own
 * answers for a running OSD (null: it couldn't say).
 */
export function removeOsdPlan(osd: Osd, pgs: Pgs, destroy: Safety, stop: Safety, held: string[]): Plan {
  if (!pgs.known) return { block: "Couldn't read the state of Ceph's data, so it isn't clear whether another copy exists. Try again when Ceph answers." };
  if (pgs.lost) return { block: `${pgWord(pgs.lost)} can't be used right now, and this disk may hold the only copy. Get Ceph's data back first, for example by starting the OSDs that are down.` };
  const facts: Fact[] = [];
  if (osd.up && destroy?.safe) return { facts: [{ t: 'Ceph says every copy it held exists elsewhere' }] };
  if (osd.isIn) return { block: `It is still in use. Take ${osd.name} out first: Ceph then copies its data to other disks. Remove it once that is done.` };
  if (pgs.moving) return { block: `Ceph is still copying data (${pgWord(pgs.moving)} to go). Wait until that is done, then remove it.${pgs.full ? ' Some disks are too full to take the data, so it is stuck: make room or add a disk.' : held.length ? ` The ${held.join(', ')} setting is on, which holds this up. Turn it off under Settings.` : ''}` };
  if (osd.up && !stop?.safe) return { block: `Ceph says it can't do without ${osd.name} now.${stop?.status ? ` ${stop.status}` : ''}` };
  if (pgs.short) facts.push({ k: 'w', t: `${pgWord(pgs.short)} ${pgs.short === 1 ? 'is' : 'are'} missing a copy, and ${pgs.short === 1 ? 'stays' : 'stay'} so until another disk takes over` });
  else if (osd.up) facts.push({ k: 'w', t: "Ceph couldn't confirm that every copy it held exists elsewhere" });
  else facts.push({ t: 'All data has its full number of copies without it' });
  if (held.length) facts.push({ k: 'w', t: `Ceph won't restore copies while ${held.join(', ')} is on` });
  return { facts };
}
/** Settings that are on and keep Ceph from copying data. */
export const holding = (flags: Row[] | null) => (flags ?? []).filter((f) => yes(f.value) && ['norebalance', 'norecover', 'nobackfill', 'pause'].includes(f.name)).map((f) => String(f.name));
export const isOn = (flags: Row[] | null, name: string) => (flags ?? []).some((f) => f.name === name && yes(f.value));

// ---- monitors, managers, metadata servers ----------------------------------------------------------------

export type Kind = 'mon' | 'mgr' | 'mds';
export type Svc = { kind: Kind; name: string; host: string; up: boolean; active: boolean; role: string; ver: string; addr: string; fs?: string };
export const KIND: Record<Kind, string> = { mon: 'monitor', mgr: 'manager', mds: 'metadata server' };

export function servicesOf(mons: Row[] | null, mgrs: Row[] | null, mdss: Row[] | null): Svc[] {
  const base = (kind: Kind, m: Row) => ({ kind, name: String(m.name), host: String(m.host ?? m.name), ver: String(m.ceph_version_short ?? ''), addr: String(m.addr ?? '').replace(/\/0$/, '') });
  return [
    ...(mons ?? []).map((m): Svc => ({ ...base('mon', m), up: yes(m.quorum) || m.state === 'running', active: yes(m.quorum), role: yes(m.quorum) ? 'in quorum' : 'not in quorum' })),
    ...(mgrs ?? []).map((m): Svc => ({ ...base('mgr', m), up: /^(active|standby)/.test(m.state ?? ''), active: m.state === 'active', role: m.state === 'active' ? 'active' : m.state === 'standby' ? 'standby' : 'stopped' })),
    ...(mdss ?? []).map((m): Svc => {
      const st = String(m.state ?? ''), up = st.startsWith('up:');
      const active = up && !/standby/.test(st);
      return { ...base('mds', m), up, active, fs: m.fs_name, role: active ? `${st === 'up:active' ? 'active' : st.slice(3)}${m.fs_name ? ` for ${m.fs_name}` : ''}` : up ? 'standby' : 'stopped' };
    }),
  ];
}

/** What stopping or removing one of these services does to the rest. `block` only when removing. */
export function losingService(s: Svc, all: Svc[], op: 'stop' | 'destroy', filesystems: number): { block?: string; facts: Fact[]; hard: boolean } {
  const same = all.filter((x) => x.kind === s.kind), left = same.filter((x) => x.name !== s.name && x.up);
  if (s.kind === 'mon') {
    const total = op === 'destroy' ? same.length - 1 : same.length, quorate = same.filter((x) => x.active && x.name !== s.name).length;
    if (op === 'destroy' && same.length === 1) return { block: 'It is the only monitor. Ceph can\'t run without one.', facts: [], hard: true };
    if (quorate * 2 <= total) {
      const why = `Only ${quorate} of ${total} monitors would be left running, which is not a majority. Ceph stops, and guests on it freeze.`;
      return op === 'destroy' ? { block: why + ' Add or start another monitor first.', facts: [], hard: true } : { facts: [{ k: 'b', t: why }], hard: true };
    }
    const spare = quorate - (Math.floor(total / 2) + 1);
    return { facts: spare < 1 ? [{ k: 'w', t: `With ${quorate} of ${total} running, Ceph stops if one more goes down` }] : [], hard: false };
  }
  if (s.kind === 'mgr') {
    if (left.length) return { facts: s.active ? [{ t: `${left[0].host} takes over` }] : [], hard: false };
    if (op === 'destroy') return { block: 'It is the only running manager. Add one on another node first.', facts: [], hard: true };
    return { facts: [{ k: 'w', t: 'No other manager is running. Guests keep working, but usage numbers stop and most changes wait' }], hard: true };
  }
  const standby = left.filter((x) => !x.active);
  if (!s.active || !filesystems) return { facts: s.up && filesystems && !standby.length ? [{ k: 'w', t: 'No standby is left to take over if the active one fails' }] : [], hard: false };
  if (standby.length) return { facts: [{ t: `${standby[0].host} takes over; files pause for a moment` }], hard: false };
  if (op === 'destroy') return { block: `It serves ${s.fs ?? 'a file system'} and no standby can take over. Add another metadata server first.`, facts: [], hard: true };
  return { facts: [{ k: 'b', t: `No standby can take over, so ${s.fs ?? 'the file system'} can't be reached until it runs again` }], hard: true };
}

// ---- pools -------------------------------------------------------------------------------------------------

/** What to know about this number of copies, or ''. */
export function copiesNote(copies: number, min: number, hosts: number): string {
  const out: string[] = [];
  if (!copies || !min) return '';
  if (copies === 1) out.push('One copy: any failed disk loses data.');
  else if (min === 1) out.push('Writing with one copy left can lose data if that disk fails too.');
  else if (min === copies) out.push('Guests freeze whenever one copy is missing, even while a node restarts.');
  if (hosts && copies > hosts) out.push(`Only ${hosts} node${hosts === 1 ? ' has' : 's have'} OSDs, so Ceph can't place ${copies} copies on different nodes.`);
  return out.join(' ');
}
export const minError = (min: string, copies: string) => (+min > +copies ? "Can't be more than the number of copies." : undefined);
export const poolName = (x: string) => (!/^[^:/\s]+$/.test(x) ? 'No spaces, colons or slashes.' : x.startsWith('.') ? 'Names that start with a dot are for Ceph itself.' : undefined);
export const isEc = (p: Row) => p.type === 'erasure';
export const appOf = (p: Row) => Object.keys(p.application_metadata ?? {});

/** Only what changed. Clearing a target or a minimum is sent as 0, which is how Ceph unsets them. */
export function poolChanges(p: Row, v: Record<string, string>): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  const was: Record<string, unknown> = { ...p, crush_rule: p.crush_rule_name, application: appOf(p)[0] };
  for (const k of ['size', 'min_size', 'pg_autoscale_mode', 'pg_num', 'pg_num_min', 'target_size_ratio', 'target_size', 'crush_rule', 'application']) {
    if (!(k in v)) continue;
    const now = v[k].trim(), old = was[k] == null || Number(was[k]) === 0 ? '' : String(was[k]);
    if (now === old || (now !== '' && Number(now) === 0 && old === '')) continue;
    if (now === '') { if (['pg_num_min', 'target_size_ratio', 'target_size'].includes(k)) out[k] = 0; continue; }
    out[k] = now;
  }
  return out;
}
/** Storages here that keep disks in a pool. Those of another Ceph cluster have their own monitors listed. */
export const storagesOn = (cfgs: Row[], pool: string) => cfgs.filter((c) => c.type === 'rbd' && !c.monhost && ((c.pool ?? 'rbd') === pool || c['data-pool'] === pool));
/** Storages here that show a CephFS. Without a name set, a storage uses the default one: the only one, or the first made. */
export const storagesOnFs = (cfgs: Row[], fs: string, all: string[]) => cfgs.filter((c) => c.type === 'cephfs' && !c.monhost && (c['fs-name'] ? c['fs-name'] === fs : all.length === 1 || all[0] === fs));

/** What is wrong with k data and m parity pieces, or undefined. */
export function ecError(k: string, m: string, domain: string, hosts: number, osds: number): string | undefined {
  if (+k < 2 || +m < 1) return 'At least 2 data and 1 parity.';
  const need = +k + +m, have = domain === 'osd' ? osds : hosts;
  if (need > have) return `Needs ${need} ${domain === 'osd' ? 'OSDs' : 'nodes with OSDs'}; there ${have === 1 ? 'is' : 'are'} ${have}.`;
}

// ---- small things ----------------------------------------------------------------------------------------------

/** The network an address is on: 10.0.0.5/24 → 10.0.0.0/24. IPv6 is left as it is, which Ceph accepts too. */
export function networkOf(cidr: string): string {
  const m = cidr.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/);
  if (!m) return cidr;
  const bits = +m[5], ip = ((+m[1] << 24) | (+m[2] << 16) | (+m[3] << 8) | +m[4]) >>> 0;
  const net = bits === 0 ? 0 : (ip & (0xffffffff << (32 - bits))) >>> 0;
  return `${net >>> 24}.${(net >>> 16) & 255}.${(net >>> 8) & 255}.${net & 255}/${bits}`;
}
export const atLeast = (version: string, major: number, minor: number) => { const [a, b] = version.split('.').map(Number); return a > major || (a === major && (b || 0) >= minor); };
export const RELEASES: Record<string, string> = { 18: 'reef', 19: 'squid', 20: 'tentacle', 21: 'umbrella' };
/** "20.2.5" out of a version in any of the shapes Proxmox reports it. */
export const shortVer = (v: unknown): string => String((v as Row)?.version?.str ?? (v as Row)?.str ?? v ?? '').match(/\d+\.\d+\.\d+/)?.[0] ?? '';
export const rate = (b: unknown) => `${size(Number(b) || 0)}/s`;
