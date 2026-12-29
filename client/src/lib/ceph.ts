// Asking Ceph through Proxmox. Any node with Ceph can answer for the whole
// cluster, so the first one that does is asked again next time.
import { get, opt, PATIENCE } from './api';
import { awake } from './cluster.svelte';
import { foundOsds, hostsOf, pgsOf, servicesOf, shortVer, stateOf, type Found, type Host, type NodeState, type Osd, type Pgs, type Svc } from './cephrules';

type Row = Record<string, any>;
export type Ceph = {
  /** ok: it answers. none: no node has it set up. down: set up, but it doesn't answer. error: couldn't be read. */
  state: 'ok' | 'none' | 'down' | 'error';
  /** The node that answers. In the other states, one to ask or set up through. */ via: string;
  error: string;
  /** Per node, where known: whether Ceph is installed, and which version. */ node: Record<string, { state: NodeState; ver: string }>;
  /** Set up in the cluster's settings, whether or not it answers. */ conf: boolean;
  status: Row | null; pgs: Pgs; hosts: Host[]; osds: Osd[]; /** The OSDs as far as known while Ceph's own list can't be read. */ found: Found[]; svcs: Svc[]; pools: Row[]; fs: Row[]; flags: Row[] | null;
  /** The parts that couldn't be read, so an empty list isn't mistaken for "none". */ unread: string[]; /** Some of those may still arrive. */ waiting: boolean;
};

let last = '';
/** Seconds after which other nodes are asked too, and a page is shown with what there is. */
const SOON = 2;
const wait = (s: number) => new Promise<void>((r) => setTimeout(r, s * 1000));
/** Which unread part each list belongs to. */
const PARTS = { tree: 'OSDs', mon: 'monitors', mgr: 'managers', mds: 'metadata servers', pools: 'pools', fs: 'file systems' } as const;
type Part = keyof typeof PARTS;

/**
 * Ceph as it is now. When it is in trouble some of its calls never end, so each gets `PATIENCE`.
 * `early` hears what has arrived when the rest takes long: `waiting` then names what is still to come.
 */
export async function readCeph(early?: (c: Ceph) => void): Promise<Ceph | null> {
  const all = awake();
  if (!all.length) return null;
  const c: Ceph = { state: 'none', via: '', error: '', node: {}, conf: false, status: null, pgs: pgsOf(null), hosts: [], osds: [], found: [], svcs: [], pools: [], fs: [], flags: null, unread: [], waiting: false };
  const err: Record<string, string> = {};
  const ask = async (n: string) => {
    try { const s = await get<Row>(`/nodes/${n}/ceph/status`, PATIENCE); if (!c.status) { c.status = s; c.via = n; } c.node[n] = { state: 'ok', ver: '' }; }
    catch (e) { err[n] = (e instanceof Error ? e.message : String(e)).replace(/^\S+: \d+ /, ''); c.node[n] = { state: stateOf(err[n]), ver: '' }; }
  };
  const first = all.includes(last) ? last : '', asked = first ? [ask(first)] : [];
  if (first) await Promise.race([asked[0], wait(SOON)]);
  if (!c.status) {
    asked.push(...all.filter((n) => n !== first).map(ask));
    // one answer is enough: a node that hangs must not hold up the others
    await new Promise<void>((done) => { asked.forEach((p) => p.then(() => { if (c.status) done(); })); Promise.all(asked).then(() => done()); });
  }
  if (!c.status) return silent(c, all, err);
  last = c.via; c.state = 'ok'; c.conf = true;
  c.pgs = pgsOf(c.status);

  const B = `/nodes/${c.via}/ceph`;
  const got: Partial<Record<Part, any>> = {};
  let meta: Row | null = null, disks: Record<string, Row[] | null> = {};
  const fill = () => {
    c.hosts = hostsOf(got.tree); c.osds = c.hosts.flatMap((h) => h.osds);
    c.svcs = servicesOf(got.mon ?? null, got.mgr ?? null, got.mds ?? null);
    c.pools = got.pools ?? []; c.fs = got.fs ?? [];
    c.unread = (Object.keys(PARTS) as Part[]).filter((k) => !got[k]).map((k) => PARTS[k]);
    c.found = got.tree ? [] : foundOsds(disks, c.status);
    if (meta?.node) for (const n of all) { const v = shortVer(meta.node[n]); c.node[n] = { state: v ? 'ok' : c.node[n]?.state ?? 'missing', ver: v }; }
  };
  const part = (k: Part, path: string) => opt(B + path, PATIENCE).then((r) => { got[k] = r; });
  const tree = part('tree', '/osd');
  let done = false;
  const rest = Promise.all([tree, part('mon', '/mon'), part('mgr', '/mgr'), part('mds', '/mds'), part('pools', '/pool'), part('fs', '/fs'),
    opt<Row[]>('/cluster/ceph/flags', PATIENCE).then((r) => { c.flags = r; }), opt<Row>('/cluster/ceph/metadata?scope=versions', PATIENCE).then((r) => { meta = r; })]).then(() => { done = true; });
  // the nodes are asked for their disks once Ceph's own list is late or failed
  const look = Promise.race([tree, wait(SOON)]).then(async () => { if (!got.tree) disks = await disksOf(all); });
  const show = () => { if (early && !done) { fill(); early({ ...c, node: { ...c.node }, waiting: true }); } };
  await Promise.race([rest, wait(SOON)]);
  show();
  look.then(show);
  await rest;
  if (!got.tree) await look;
  fill();
  return c;
}

/** No node could tell Ceph's state: it isn't set up, or it is but doesn't answer. */
async function silent(c: Ceph, all: string[], err: Record<string, string>): Promise<Ceph> {
  const pick = (s: NodeState) => all.find((n) => c.node[n]?.state === s);
  // the nodes share Ceph's settings, so when one says there are none, another that hangs has none either
  const bare = pick('uninit'), down = bare ? undefined : pick('down'), bad = pick('error');
  c.state = down ? 'down' : bad ? 'error' : 'none';
  c.via = down ?? bad ?? bare ?? all[0];
  c.error = err[c.via] ?? '';
  c.conf = !!down;
  if (!down) return c;
  // the services are in the settings and the disks are on the nodes, so both can be listed and started while Ceph itself is silent
  const ask = all.filter((n) => c.node[n]?.state === 'down').slice(0, 3);
  const anyOf = async (k: string) => { try { return await Promise.any(ask.map((n) => get<Row[]>(`/nodes/${n}/ceph/${k}`, PATIENCE).then((r) => r ?? Promise.reject()))); } catch { return null; } };
  const [mon, mgr, mds, disks] = await Promise.all([anyOf('mon'), anyOf('mgr'), anyOf('mds'), disksOf(all)]);
  c.svcs = servicesOf(mon, mgr, mds);
  c.unread = ([['monitors', mon], ['managers', mgr], ['metadata servers', mds]] as const).filter(([, x]) => !x).map(([n]) => n);
  c.found = foundOsds(disks, null);
  return c;
}
const disksOf = async (all: string[]) => Object.fromEntries(await Promise.all(all.map(async (n) => [n, await opt<Row[]>(`/nodes/${n}/disks/list?skipsmart=1`, PATIENCE)] as const)));

/** Nodes that can get a Ceph service or OSD now. */
export const ready = (c: Ceph) => awake().filter((n) => c.node[n]?.state === 'ok' || (c.state === 'ok' && !c.node[n]));
/** The most copies any replicated pool keeps. */
export const mostCopies = (c: Ceph) => Math.max(1, ...c.pools.filter((p) => p.type !== 'erasure' && p.pool_name !== '.mgr').map((p) => Number(p.size) || 3));
