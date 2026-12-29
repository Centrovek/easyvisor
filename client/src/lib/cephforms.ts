// Everything the Ceph pages can do: set it up, and add, change, stop and
// remove its services, OSDs, pools and file systems. All through Proxmox's own
// calls. What is safe is decided in cephrules.ts, on data read again first.
import { changed, get, opt, PATIENCE, taskOk, waitTask, write } from './api';
import { isOff, nodes } from './cluster.svelte';
import { ask, type Fact } from './confirm.svelte';
import { openConsole } from './consoles.svelte';
import { openForm, clean, type Field, type Opt, type Vals } from './form.svelte';
import { decimal, size } from './format';
import { short } from './diskrules';
import { said } from './lang';
import { mostCopies, readCeph, ready, type Ceph } from './ceph';
import { appOf, copiesNote, ecError, holding, isEc, isOn, keepsToClass, KIND, losingService, minError, networkOf, poolChanges, poolName, RELEASES, removeOsdPlan, roomWithout, ruleClasses, storagesOn, storagesOnFs, type Kind, type Osd, type Safety, type Svc } from './cephrules';

type Row = Record<string, any>;
const enc = encodeURIComponent;
const say = (title: string, body?: string, pre?: string) => ask({ level: 'block', title, body, pre });
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const list = (x: string[], max = 6) => (x.length > max ? `${x.slice(0, max).join(', ')} and ${x.length - max} more` : x.join(', '));
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const int = (min: number, max: number) => (x: string) => (/^\d+$/.test(x) && +x >= min && +x <= max ? undefined : `A whole number from ${min} to ${max}.`);
const typedName = (name: string): Field => ({ k: 'typed', label: `Type ${name} to confirm`, req: true, wide: true, check: (x) => (x.trim() === name ? undefined : 'That is not its name.') });

/** Start something, wait for it if it is a task, and report a failure. Returns whether it worked. */
async function run(failed: string, start: () => Promise<unknown>, node = ''): Promise<boolean> {
  try { await finish(start, node); return true; } catch (e) { await say(failed, why(e)); return false; }
}
export async function finish(start: () => Promise<unknown>, node = '') {
  const r = await start();
  if (typeof r !== 'string' || !r.startsWith('UPID:')) return;
  const st = await waitTask(node || r.split(':')[1], r, 600);
  if (!taskOk(st)) throw new Error(st === 'timeout' ? 'Still running; see Tasks.' : st);
}
/** Removing an OSD fails at the very end when its disk is gone or broken: Proxmox then can't tidy up the disk, but Ceph has let go of the OSD. What to say then, or '' when it isn't so. */
export async function goneAnyway(id: number, why: string): Promise<string> {
  const c = await readCeph().catch(() => null);
  return c?.state === 'ok' && !c.unread.includes('OSDs') && !c.osds.some((o) => o.id === id) ? `osd.${id} is removed from Ceph. Only its disk couldn't be tidied up, which is normal when the disk is gone: ${why}` : '';
}
/** Ceph as it is now; nothing is decided on an old page. */
async function fresh(title: string): Promise<Ceph | null> {
  const c = await readCeph();
  if (c?.state === 'ok') return c;
  await say(title, `Ceph doesn't answer now.${c?.error ? ` ${c.error}` : ''}`);
  return null;
}
export const safety = (node: string, service: string, id: string, action: 'stop' | 'destroy') => opt<NonNullable<Safety>>(`/nodes/${node}/ceph/cmd-safety?${new URLSearchParams({ service, id, action })}`, PATIENCE);
export const power = (host: string, op: 'start' | 'stop' | 'restart', service: string) => write('POST', `/nodes/${host}/ceph/${op}`, { service });

// ---- setting it up ------------------------------------------------------------------------------

export function install(node: string, c: Ceph) {
  // every node should run the same release, so follow the ones that have it
  const have = Object.values(c.node).map((n) => RELEASES[n.ver.split('.')[0]]).find(Boolean) ?? '';
  openForm({
    title: `Install Ceph on ${node}`, ok: 'Open a shell',
    intro: 'Opens a shell on the node with the install command typed in. Read it, press Enter, and answer its questions there. You need to be signed in as root.',
    fields: [
      { k: 'repo', label: 'Package source', type: 'select', wide: true, options: [['no-subscription', 'No subscription (home use)'], ['enterprise', 'Enterprise (needs a subscription)'], ['test', 'Test'], ['manual', 'Leave the sources alone, they are set up already']] },
      { k: 'version', label: 'Release', type: 'select', wide: true, def: have, options: [['', "Proxmox's default"], ...['squid', 'tentacle', 'umbrella'].map((r): Opt => [r, `${r[0].toUpperCase()}${r.slice(1)}${r === have ? ' (what the other nodes run)' : ''}`])],
        help: 'All nodes should run the same one. A node refuses a release its Proxmox version doesn\'t offer.' },
    ],
    submit: async (v) => { openConsole({ kind: 'shell', node, run: `pveceph install --repository ${v.repo}${v.version ? ` --version ${v.version}` : ''}` }); },
  });
}

/** The networks a node is on, as choices. */
async function networks(node: string): Promise<Opt[]> {
  const seen = new Map<string, string>();
  for (const i of (await opt<Row[]>(`/nodes/${node}/network`)) ?? []) for (const a of [i.cidr, i.cidr6]) if (a) { const n = networkOf(a); if (!seen.has(n)) seen.set(n, `${n} · ${i.iface}${i.comments ? ` (${String(i.comments).trim()})` : ''}`); }
  return [...seen];
}
export async function setUp(node: string) {
  const nets = await networks(node);
  if (!nets.length) { await say("Can't set up Ceph", `Couldn't find a network with an address on ${node}.`); return; }
  openForm({
    title: 'Set up Ceph', ok: 'Set up',
    intro: `Writes Ceph's settings for the whole cluster and starts the first monitor, on ${node}. Nothing on any disk changes.`,
    warn: (v) => copiesNote(+v.size, +v.min, 0) || undefined,
    fields: [
      { k: 'public', label: 'Network', type: 'select', wide: true, options: nets, help: 'Guests\' disk traffic runs over it. Every node needs an address on it, and it is hard to change later. 10 Gbit/s or faster is best.' },
      { k: 'private', label: 'Network for copying between disks', type: 'select', wide: true, options: [['', 'the same one'], ...nets], help: 'A second one keeps copying and rebuilding out of the guests\' way.' },
      { k: 'size', label: 'Copies of everything', def: '3', type: 'number', req: true, more: true, check: int(2, 7) },
      { k: 'min', label: 'Copies needed to keep running', def: '2', type: 'number', req: true, more: true, check: (x, v) => int(1, 7)(x) ?? minError(x, v.size) },
    ],
    submit: async (v) => {
      // Proxmox keeps existing settings if this runs twice
      await write('POST', `/nodes/${node}/ceph/init`, clean({ network: v.public, 'cluster-network': v.private && v.private !== v.public ? v.private : '', size: v.size, min_size: v.min }));
      return write<string>('POST', `/nodes/${node}/ceph/mon/${enc(node)}`);
    },
  });
}

// ---- monitors, managers, metadata servers -----------------------------------------------------------

export async function addService(kind: Kind, c: Ceph, node?: string) {
  const title = `Add a ${KIND[kind]}`;
  const taken = new Set(c.svcs.filter((s) => s.kind === kind).map((s) => s.host));
  const has = c.state === 'ok' ? ready(c) : Object.keys(c.node).filter((n) => c.node[n].state !== 'missing');
  // a node can run several metadata servers, but one of the others
  const free = (node ? [node] : has).filter((n) => has.includes(n) && (kind === 'mds' || !taken.has(n)));
  if (!free.length) { await say(title, node ? (has.includes(node) ? `${node} already has one.` : `Ceph isn't installed on ${node}. Install it first.`) : `Every node with Ceph already has one.`); return; }
  free.sort((a, b) => Number(taken.has(a)) - Number(taken.has(b)));
  const nameFor = (n: string) => { const all = new Set(c.svcs.filter((s) => s.kind === 'mds').map((s) => s.name)); if (!all.has(n)) return n; let i = 2; while (all.has(`${n}-${i}`)) i++; return `${n}-${i}`; };
  openForm({
    title, ok: 'Add',
    intro: { mon: 'Monitors keep track of the cluster, and more than half must run. Have three (or five on a big cluster), on different nodes.', mgr: 'One manager is active, the others stand by. Have two or three.', mds: 'Needed for CephFS. Have one per file system, and one more that stands by.' }[kind],
    warn: () => (kind === 'mon' && c.svcs.filter((s) => s.kind === 'mon').length === 2 ? undefined : kind === 'mon' && c.svcs.filter((s) => s.kind === 'mon').length % 2 ? 'This makes an even number, which protects no better than one less. Add another after it.' : undefined),
    fields: [
      { k: 'node', label: 'On node', type: 'select', req: true, options: free.map((n): Opt => [n, n]) },
      ...(kind === 'mon' ? [{ k: 'addr', label: 'Address', more: true, placeholder: 'found automatically', help: "Only if the node has several addresses on Ceph's network" } as Field] : []),
    ],
    submit: (v) => write<string>('POST', `/nodes/${v.node}/ceph/${kind}/${enc(kind === 'mds' ? nameFor(v.node) : v.node)}`, clean({ 'mon-address': v.addr?.trim() })),
  });
}
const svcName = (s: Svc) => `${KIND[s.kind]} ${s.name}`;
const same = (s: Svc) => (x: Svc) => x.kind === s.kind && x.name === s.name;
/** Read again where possible. When Ceph is down the page's own list is all there is. */
async function current(s: Svc, old: Ceph): Promise<{ c: Ceph; s: Svc }> { const c = (await readCeph()) ?? old; return { c, s: c.svcs.find(same(s)) ?? s }; }

export async function powerService(old: Svc, op: 'start' | 'stop' | 'restart', page: Ceph) {
  const verb = { start: 'Start', stop: 'Stop', restart: 'Restart' }[op];
  if (op !== 'start') {
    const { c, s } = await current(old, page);
    const L = losingService(s, c.svcs, 'stop', c.fs.length || (s.fs ? 1 : 0));
    const facts = [...L.facts]; let hard = s.up && L.hard && c.state === 'ok';
    if (s.up && s.kind === 'mon' && c.state === 'ok') {
      const ok = await safety(c.via, 'mon', s.name, 'stop');
      if (ok && !ok.safe && !L.hard) { facts.push({ k: 'b', t: `Ceph advises against it: ${ok.status ?? 'no reason given'}` }); hard = true; }
    }
    if (op === 'restart' && hard) facts.push({ t: 'It should be back within a minute' });
    if (!(await ask({ level: hard ? 'typed' : 'quick', name: s.name, danger: op === 'stop' || hard, ok: verb, title: `${verb} ${svcName(s)}?`, facts,
      body: op === 'stop' ? `It stays off until you start it, or ${s.host} restarts.` : 'It is away for a few seconds.' }))) return;
  }
  await run(`${svcName(old)} didn't ${op}`, () => power(old.host, op, `${old.kind}.${old.name}`), old.host);
}
export async function removeService(old: Svc, page: Ceph) {
  const title = `Can't remove ${svcName(old)}`;
  const c = await fresh(title);
  if (!c) return;
  const s = c.svcs.find(same(old));
  if (!s) { await say(title, 'It is gone already.'); return; }
  if (c.unread.some((u) => ['monitors', 'managers', 'metadata servers', 'file systems'].includes(u))) { await say(title, `Couldn't read Ceph's ${c.unread.map(said).join(', ')}, so it isn't clear what depends on it.`); return; }
  const L = losingService(s, c.svcs, 'destroy', c.fs.length);
  if (L.block) { await say(title, L.block); return; }
  const facts = [...L.facts];
  if (s.kind === 'mon') {
    const ok = await safety(c.via, 'mon', s.name, 'destroy');
    if (!ok) facts.push({ k: 'w', t: "Couldn't ask Ceph whether this is safe" });
    else if (!ok.safe) { await say(title, `Ceph says it isn't safe now: ${ok.status ?? 'no reason given'}`); return; }
  }
  if (await ask({ level: 'typed', danger: true, ok: 'Remove', name: s.name, title: `Remove ${svcName(s)}?`, facts, body: `Stops it and deletes it from ${s.host}. No guest data is on it. You can add it again later.` }))
    await run(`${svcName(s)} wasn't removed`, () => write('DELETE', `/nodes/${s.host}/ceph/${s.kind}/${enc(s.name)}`), s.host);
}

// ---- OSDs -----------------------------------------------------------------------------------------------

export async function addOsd(c: Ceph, node?: string) {
  const can = ready(c).filter((n) => !node || n === node);
  if (!can.length) { await say("Can't add a disk", node ? `Ceph isn't installed on ${node}. Install it first.` : 'No node has Ceph installed.'); return; }
  const kinds = new Map<string, Promise<Row[]>>();
  const read = (n: string, type: string) => { const k = `${type} ${n}`; if (!kinds.has(k)) kinds.set(k, get<Row[]>(`/nodes/${n}/disks/list?type=${type}&include-partitions=1`).catch(() => [])); return kinds.get(k)!; };
  const found = (await Promise.all(can.map(async (n) => [n, (await read(n, 'unused')).length] as const))).filter(([, k]) => k);
  if (!found.length) { await say('No empty disk', `${node ? node : 'No node with Ceph'} has ${node ? 'no' : 'an'} empty disk. If a disk may be erased, wipe it first on the node's Disks page.`); return; }
  const label = (d: Row) => `${short(d.devpath)} · ${[d.model && d.model !== 'unknown' ? d.model : '', size(d.size), d.type && d.type !== 'unknown' ? String(d.type).toUpperCase() : '', d.parent ? 'partition' : ''].filter(Boolean).join(' · ')}`;
  const choice = async (n: string, type: string): Promise<Opt[]> => (n ? (await read(n, type)).map((d): Opt => [d.devpath, label(d)]) : []);
  const differs = (what: string) => (x: string, v: Vals) => (x && x === v.dev ? `Pick another disk than the one for the data, or leave ${what} there.` : undefined);
  const gib = (min: number) => (x: string) => (/^\d+(\.\d+)?$/.test(x) && +x >= min ? undefined : `A number from ${min}.`);
  const one = (v: Vals) => !v.split || v.split === '1';
  const hosts = c.hosts.filter((h) => h.osds.length).length;
  openForm({
    title: 'Give Ceph a disk', ok: 'Erase and add', long: true, danger: () => true,
    warn: () => `The chosen disk is erased. ${hosts ? 'Ceph then moves some data onto it, which can slow guests for a while.' : 'Ceph needs OSDs on three nodes to keep three copies.'}${isOn(c.flags, 'noin') ? ' The noin setting is on, so it won\'t be used until that is off.' : ''}`,
    fields: [
      { k: 'node', label: 'Node', type: 'select', req: true, options: found.map(([n, k]): Opt => [n, `${n} (${plural(k, 'empty disk')})`]) },
      { k: 'dev', label: 'Disk', type: 'select', req: true, options: (v) => choice(v.node, 'unused') },
      { k: 'cls', label: 'Kind of disk', type: 'select', more: true, options: [['', 'found automatically'], ['hdd', 'HDD'], ['ssd', 'SSD'], ['nvme', 'NVMe']], help: 'Lets a pool use only one kind' },
      { k: 'split', label: 'OSDs on this disk', type: 'number', more: true, def: '1', check: int(1, 16), help: 'More than 1 only helps very fast NVMe disks' },
      { k: 'db', label: 'Database on', type: 'select', more: true, wide: true, show: one, options: async (v) => [['', 'the same disk'], ...(await choice(v.node, 'journal_disks'))], check: differs('the database'), help: 'A faster disk speeds up a hard disk. Several OSDs can share it, but they are all lost if it fails.' },
      { k: 'dbsize', label: 'Database size', unit: 'GiB', type: 'number', more: true, show: (v) => one(v) && !!v.db, check: gib(1), placeholder: '10% of the disk' },
      { k: 'wal', label: 'Write-ahead log on', type: 'select', more: true, wide: true, show: one, options: async (v) => [['', 'the same place as the database'], ...(await choice(v.node, 'journal_disks'))], check: differs('the log') },
      { k: 'walsize', label: 'Log size', unit: 'GiB', type: 'number', more: true, show: (v) => one(v) && !!v.wal, check: gib(0.5), placeholder: '1% of the disk' },
      { k: 'encrypt', label: 'Encrypt it', type: 'check', more: true, help: "Protects a disk that is thrown away or taken out. Ceph's monitors keep the key." },
    ],
    submit: (v) => write<string>('POST', `/nodes/${v.node}/ceph/osd`, clean({ dev: v.dev, 'crush-device-class': v.cls, 'osds-per-device': one(v) ? '' : v.split, db_dev: v.db, db_dev_size: v.dbsize, wal_dev: v.wal, wal_dev_size: v.walsize, encrypted: v.encrypt ? 1 : '' })),
  });
}

/** Read Ceph again and find this OSD in it. */
async function freshOsd(o: Pick<Osd, 'id'>, title: string) {
  const c = await fresh(title);
  if (c?.unread.includes('OSDs')) { await say(title, "Ceph doesn't answer for its disks now, so it isn't clear whether this is safe."); return null; }
  const now = c?.osds.find((x) => x.id === o.id);
  if (c && !now) await say(title, 'Ceph doesn\'t list it any more.');
  return c && now ? { c, o: now } : null;
}

export async function osdIn(o: Osd) {
  if (await ask({ level: 'quick', ok: 'Put in', title: `Put ${o.name} back in?`, body: 'Ceph moves data onto it again, which can slow guests for a while.' }))
    await run(`${o.name} wasn't put in`, () => write('POST', `/nodes/${o.host}/ceph/osd/${o.id}/in`));
}
export async function osdOut(old: Osd) {
  const f = await freshOsd(old, `Can't take ${old.name} out`);
  if (!f) return;
  const { c, o } = f;
  const rules = ruleClasses(String((await opt<string>(`/nodes/${c.via}/ceph/crush`, PATIENCE)) ?? ''));
  const facts: Fact[] = [], room = roomWithout(o, c.hosts, mostCopies(c), keepsToClass(o, c.unread.includes('pools') ? null : c.pools, rules));
  if (room === 'tight') facts.push({ k: 'b', t: 'The other disks don\'t have room for its data. They could fill up, and then guests on Ceph freeze' });
  if (room === 'none') facts.push({ k: 'w', t: 'No other disk may take these copies, so its data keeps one copy less until another disk is added' });
  if (c.pgs.lost) facts.push({ k: 'b', t: "Some of Ceph's data can't be used right now. Get that back first" });
  else if (c.pgs.short) facts.push({ k: 'w', t: `${plural(c.pgs.short, 'placement group')} already ${c.pgs.short === 1 ? 'misses' : 'miss'} a copy` });
  const held = holding(c.flags);
  if (held.length) facts.push({ k: 'w', t: `Nothing moves while ${held.join(', ')} is on (Settings)` });
  const hard = facts.some((x) => x.k === 'b');
  if (await ask({ level: hard ? 'typed' : 'quick', name: o.name, danger: hard, ok: 'Take out', facts, title: `Take ${o.name} out?`,
    body: `Ceph copies its ${size(o.bytes_used)} to other disks and stops using it. It keeps running meanwhile, and you can put it back in at any time.` }))
    await run(`${o.name} wasn't taken out`, () => write('POST', `/nodes/${o.host}/ceph/osd/${o.id}/out`));
}

export async function osdPower(old: Pick<Osd, 'id' | 'name' | 'host'>, op: 'start' | 'stop' | 'restart') {
  const verb = { start: 'Start', stop: 'Stop', restart: 'Restart' }[op];
  if (op !== 'start') {
    const f = await freshOsd(old, `Can't ${op} ${old.name}`);
    if (!f) return;
    const { c, o } = f, ok = o.up ? await safety(c.via, 'osd', String(o.id), 'stop') : { safe: true };
    const facts: Fact[] = [];
    if (!ok) facts.push({ k: 'w', t: "Couldn't ask Ceph whether this is safe" });
    else if (!ok.safe) facts.push({ k: 'b', t: `Some data can't be used without it, so guests freeze until it is back.${'status' in ok && ok.status ? ` Ceph says: ${ok.status}` : ''}` });
    if (op === 'stop' && o.isIn && !isOn(c.flags, 'noout')) facts.push({ t: 'After about 10 minutes Ceph takes it out and copies its data elsewhere. Turn on noout under Settings to prevent that' });
    const hard = !ok?.safe;
    if (!(await ask({ level: hard ? 'typed' : 'quick', name: o.name, danger: hard || op === 'stop', ok: verb, facts, title: `${verb} ${o.name}?`,
      body: op === 'stop' ? 'Its data is kept, and Ceph runs with one copy less meanwhile.' : 'Ceph runs with one copy less for a few seconds.' }))) return;
  }
  await run(`${old.name} didn't ${op}`, () => power(old.host, op, old.name), old.host);
}

export const scrub = (o: Osd) => openForm({
  title: `Check the data on ${o.name}`, ok: 'Start',
  intro: 'Compares its copies with those on other disks. Ceph does this by itself every day (quick) and every week (thorough); it runs in the background.',
  fields: [{ k: 'deep', label: 'How', type: 'select', wide: true, options: [['', 'Quick: names, sizes and times'], ['1', 'Thorough: reads all data, which can slow guests']] }],
  submit: async (v) => { await write('POST', `/nodes/${o.host}/ceph/osd/${o.id}/scrub`, v.deep ? { deep: 1 } : undefined); },
});

export async function osdDetails(o: Osd) {
  const [m, lv] = await Promise.all([opt<Row>(`/nodes/${o.host}/ceph/osd/${o.id}/metadata`), opt<Row>(`/nodes/${o.host}/ceph/osd/${o.id}/lv-info`)]);
  if (!m && !lv) { await say(o.name, `Couldn't read its details from ${o.host}.`); return; }
  const line = (k: string, v: unknown) => (v == null || v === '' ? '' : `${k}: ${v}`), g = m?.osd ?? {};
  const text = [
    line('Node', g.hostname ?? o.host), line('Version', g.version), line('Memory', g.mem_usage ? size(g.mem_usage) : ''), line('Data kept as', g.osd_objectstore), line('Folder', g.osd_data),
    line('Address for guests', g.front_addr), line('Address for copying', g.back_addr),
    ...(m?.devices ?? []).flatMap((d: Row) => ['', { block: 'Data', db: 'Database', wal: 'Write-ahead log' }[String(d.device)] ?? String(d.device), line('  Disk', d.devices), line('  Size', d.size ? size(d.size) : ''), line('  Type', d.type), line('  Discard', d.support_discard == null ? '' : d.support_discard && d.support_discard !== '0' ? 'supported' : 'not supported')]),
    ...(lv ? ['', 'Volume', line('  Name', `${lv.vg_name}/${lv.lv_name}`), line('  Made', lv.creation_time)] : []),
  ].filter((x, i, a) => x !== '' || (i > 0 && a[i + 1])).join('\n');
  await say(o.name, undefined, text);
}

export async function removeOsd(old: Osd) {
  const title = `Can't remove ${old.name} yet`;
  const plan = async () => {
    const f = await freshOsd(old, title);
    if (!f) return null;
    const { c, o } = f, id = String(o.id);
    const [d, s] = o.up ? await Promise.all([safety(c.via, 'osd', id, 'destroy'), safety(c.via, 'osd', id, 'stop')]) : [null, null];
    return { o, p: removeOsdPlan(o, c.pgs, d, s, holding(c.flags)) };
  };
  const f = await plan();
  if (!f) return;
  const { o, p } = f;
  let note = '';
  if ('block' in p) { await say(title, p.block); return; }
  if (isOff(nodes().find((n) => n.node === o.host))) { await say(title, `${o.host} is off. Its OSDs can only be removed while it runs.`); return; }
  openForm({
    title: `Remove ${o.name} from ${o.host}`, ok: 'Remove', long: true, danger: () => true,
    warn: `${p.facts.map((x) => x.t).join('. ')}. The data on this disk can't be used again afterwards.`,
    fields: [
      { k: 'wipe', label: 'Wipe its disk, so it can be used again', type: 'check', def: '1', help: 'Leave it off to look at the disk later' },
      typedName(o.name),
    ],
    submit: async (v, ctx) => {
      // the dialog may have been open for a while
      ctx.say('Checking again…');
      const again = await plan();
      if (!again) throw new Error('Nothing was changed.');
      if ('block' in again.p) throw new Error(again.p.block);
      const now = again.o, B = `/nodes/${now.host}/ceph/osd/${now.id}`;
      if (now.isIn) { ctx.say('Taking it out…'); await write('POST', B + '/out'); }
      if (now.up) {
        ctx.say('Stopping it…');
        await finish(() => power(now.host, 'stop', now.name), now.host);
        for (let i = 0; i < 30 && (await readCeph())?.osds.find((x) => x.id === now.id)?.up; i++) await new Promise((r) => setTimeout(r, 2000));
      }
      return write<string>('DELETE', `${B}${v.wipe ? '?cleanup=1' : ''}`);
    },
    wait: async (node, upid) => { const st = await waitTask(node, upid, 600); if (!taskOk(st) && st !== 'timeout') note = await goneAnyway(o.id, st); return note ? 'OK' : st; },
    done: () => { changed(); if (note) void say(`${o.name} is removed`, note); },
  });
}

// ---- pools ---------------------------------------------------------------------------------------------------

const ratio = (x: string) => (/^\d+(\.\d+)?$/.test(x) ? undefined : 'A number, like 0.5.');
const bytes = (x: string) => (/^\d+(\.\d+)?[KMGT]?$/.test(x) ? undefined : 'A size like 500G or 2T.');
const APPS: Opt[] = [['rbd', 'Guest disks (RBD)'], ['cephfs', 'CephFS'], ['rgw', 'Object storage (RGW)']];
const rules = async (c: Ceph, cur = ''): Promise<Opt[]> => { const r = ((await opt<Row[]>(`/nodes/${c.via}/ceph/rules`)) ?? []).map((x) => String(x.name)); return (cur && !r.includes(cur) ? [cur, ...r] : r).map((x) => [x, x]); };
const hostCount = (c: Ceph) => c.hosts.filter((h) => h.osds.some((o) => o.isIn)).length;

function sizing(p?: Row): Field[] {
  return [
    { k: 'pg_autoscale_mode', label: 'Placement groups', type: 'select', more: true, def: p?.pg_autoscale_mode ?? 'on', options: [['on', 'Ceph sets the number'], ['warn', 'Ceph only warns'], ['off', 'Set by hand']], help: 'The pieces a pool is split into' },
    { k: 'pg_num', label: p ? 'Number' : 'Number to start with', type: 'number', more: true, def: String(p?.pg_num ?? ''), placeholder: '128', show: (v) => !p || v.pg_autoscale_mode !== 'on', check: int(1, 32768), help: 'A power of 2' },
    { k: 'pg_num_min', label: 'Never fewer than', type: 'number', more: true, def: p?.pg_num_min ? String(p.pg_num_min) : '', placeholder: 'no limit', check: int(0, 32768) },
    { k: 'target_size_ratio', label: 'Expected share of all space', more: true, def: p?.target_size_ratio ? String(p.target_size_ratio) : '', placeholder: 'unknown', check: ratio, help: 'Compared with the other pools\' shares. Helps Ceph choose the number.' },
    { k: 'target_size', label: 'Or expected size', more: true, def: p?.target_size ? String(p.target_size) : '', placeholder: 'e.g. 500G', check: bytes, help: 'Not used when a share is given' },
  ];
}

export async function addPool(c: Ceph) {
  if (!c.osds.length) { await say("Can't add a pool", 'Ceph has no disks yet. Give it some first.'); return; }
  const hosts = hostCount(c), ec = (v: Vals) => v.kind === 'ec';
  const all = c.osds.filter((o) => o.isIn).length;
  const three = Math.min(3, Math.max(2, hosts));
  openForm({
    title: 'Add a pool', ok: 'Add', long: true,
    warn: (v) => (ec(v) ? `Uses ${decimal(((+v.k || 0) + (+v.m || 0)) / (+v.k || 1), 2, 2)}× the space, and survives losing ${+v.m || 0}. Slower than copies, and best for big files.` : copiesNote(+v.size, +v.min_size, hosts)) || undefined,
    fields: [
      { k: 'name', label: 'Name', req: true, check: (x) => poolName(x) ?? (c.pools.some((p) => [x, `${x}-data`, `${x}-metadata`].includes(p.pool_name)) ? 'There is a pool with that name.' : undefined) },
      { k: 'kind', label: 'Protect data with', type: 'select', options: [['copies', 'Copies (best for guests)'], ['ec', 'Erasure coding (saves space)']] },
      { k: 'k', label: 'Data pieces', type: 'number', def: '2', req: true, show: ec, check: (x, v) => ecError(x, v.m, v.domain, hosts, all) },
      { k: 'm', label: 'Parity pieces', type: 'number', def: '1', req: true, show: ec, help: 'How many may be lost' },
      { k: 'domain', label: 'Each piece on another', type: 'select', show: ec, options: [['host', 'node'], ['osd', 'disk']] },
      { k: 'cls', label: 'Only on', type: 'select', show: ec, options: [['', 'any disk'], ...[...new Set(c.osds.map((o) => o.device_class).filter(Boolean))].map((x): Opt => [x, String(x).toUpperCase()])] },
      { k: 'size', label: 'Copies', type: 'number', def: String(three), req: true, show: (v) => !ec(v), check: int(2, 7), help: '3 is best' },
      { k: 'min_size', label: 'Copies needed to keep running', type: 'number', def: three > 2 ? '2' : '1', req: true, show: (v) => !ec(v), check: (x, v) => int(1, 7)(x) ?? minError(x, v.size) },
      { k: 'add', label: 'Add it as storage for guests', type: 'check', def: '1' },
      { k: 'application', label: 'Used for', type: 'select', more: true, options: APPS, show: (v) => !ec(v) && !v.add },
      { k: 'crush_rule', label: 'Placement rule', type: 'select', more: true, options: () => rules(c), show: (v) => !ec(v), help: 'Says which disks to use' },
      ...sizing(),
    ],
    submit: (v) => write<string>('POST', `/nodes/${c.via}/ceph/pool`, clean({
      name: v.name, add_storages: v.add ? 1 : 0, application: v.application || 'rbd', crush_rule: v.crush_rule,
      size: v.size, min_size: v.min_size, pg_autoscale_mode: v.pg_autoscale_mode, pg_num: v.pg_num, pg_num_min: v.pg_num_min, target_size_ratio: v.target_size_ratio, target_size: v.target_size,
      'erasure-coding': ec(v) ? `k=${v.k},m=${v.m},failure-domain=${v.domain}${v.cls ? `,device-class=${v.cls}` : ''}` : '',
    })),
  });
}

export function editPool(p: Row, c: Ceph) {
  const hosts = hostCount(c), name = String(p.pool_name), app = appOf(p);
  openForm({
    title: `Edit pool ${name}`, ok: 'Save', long: true,
    warn: (v) => {
      if (isEc(p)) return "An erasure coded pool's pieces can't be changed after it is made.";
      const moves = +v.size > p.size ? 'Ceph makes the extra copies in the background, which takes space and can slow guests. ' : v.crush_rule && v.crush_rule !== p.crush_rule_name ? 'Ceph moves the data to where the new rule says, which can slow guests for a while. ' : +v.size && +v.size < p.size ? 'Data is less protected with fewer copies. ' : '';
      return `${moves}${copiesNote(+v.size, +v.min_size, hosts)}`.trim() || undefined;
    },
    fields: [
      ...(isEc(p) ? [] : [
        { k: 'size', label: 'Copies', type: 'number', def: String(p.size), req: true, check: (x) => (+x === p.size ? undefined : int(2, 7)(x)) },
        { k: 'min_size', label: 'Copies needed to keep running', type: 'number', def: String(p.min_size), req: true, check: (x, v) => int(1, 7)(x) ?? minError(x, v.size) },
        { k: 'crush_rule', label: 'Placement rule', type: 'select', more: true, def: p.crush_rule_name, options: () => rules(c, p.crush_rule_name), help: 'Says which disks to use' },
      ] as Field[]),
      ...(app.length === 1 && APPS.some(([a]) => a === app[0]) ? [{ k: 'application', label: 'Used for', type: 'select', more: true, def: app[0], options: APPS } as Field] : []),
      ...sizing(p),
    ],
    submit: async (v) => {
      const ch = poolChanges(p, v);
      if (Object.keys(ch).length) return write<string>('PUT', `/nodes/${c.via}/ceph/pool/${enc(name)}`, ch);
    },
  });
}

/** The guest disks or files on some storages, and the storages that couldn't be read. */
async function contents(on: Row[], via: string) {
  const got = await Promise.all(on.map((s) => {
    const ok = s.nodes ? String(s.nodes).split(',') : [];
    const from = !ok.length || ok.includes(via) ? via : nodes().find((n) => n.status === 'online' && ok.includes(n.node!))?.node;
    return s.disable || !from ? null : opt<Row[]>(`/nodes/${from}/storage/${enc(s.storage)}/content`);
  }));
  return { vols: got.flatMap((l) => l ?? []), unread: on.filter((_, i) => !got[i]).map((s) => String(s.storage)) };
}

export async function removePool(p: Row) {
  const name = String(p.pool_name), title = `Can't remove pool ${name}`;
  if (name.startsWith('.')) { await say(title, 'Ceph itself uses it.'); return; }
  const [c, cfgs] = await Promise.all([fresh(title), opt<Row[]>('/storage')]);
  if (!c) return;
  if (!cfgs || c.unread.includes('file systems') || c.unread.includes('pools')) { await say(title, "Couldn't read what uses it."); return; }
  const now = c.pools.find((x) => x.pool_name === name);
  if (!now) { await say(title, 'It is gone already.'); return; }
  const fs = c.fs.find((f) => [f.metadata_pool, f.data_pool, ...(f.data_pools ?? [])].includes(name));
  if (fs) { await say(title, `File system ${fs.name} keeps its files in it. Remove the file system instead.`); return; }
  const on = storagesOn(cfgs, name), { vols, unread } = await contents(on, c.via);
  if (vols.length) { const ids = [...new Set(vols.map((v) => String(v.vmid ?? v.volid)))]; await say(title, `It holds ${plural(vols.length, 'disk')} of guests ${list(ids)}. Move them to another storage or delete them first.`); return; }
  if (unread.length) { await say(title, `Couldn't look at storage ${list(unread)}, which uses it, so it isn't clear whether guests have disks there. Turn that storage on first.`); return; }
  const used = Number(now.bytes_used) || 0;
  openForm({
    title: `Remove pool ${name}`, ok: 'Remove', long: true, danger: () => true,
    warn: `Everything in it is deleted for good. ${on.length ? 'No guest has a disk on it.' : `No storage here uses it, but something else might${used > 1e6 ? `: it holds ${size(used)}` : ''}. Check that no other cluster or program does.`}`,
    fields: [
      ...(on.length ? [{ k: 'config', label: `Remove storage ${on.map((s) => s.storage).join(', ')} from Proxmox too`, type: 'check', def: '1', help: 'Without the pool it stops working' } as Field] : []),
      typedName(name),
    ],
    // `force` is never sent: with it Proxmox would delete a pool that guests still use
    submit: (v) => write<string>('DELETE', `/nodes/${c.via}/ceph/pool/${enc(name)}${v.config ? '?remove_storages=1' : ''}`),
  });
}

// ---- file systems ------------------------------------------------------------------------------------------------

export async function addFs(c: Ceph) {
  const title = "Can't add a file system";
  if (!c.osds.length) { await say(title, 'Ceph has no disks yet. Give it some first.'); return; }
  const spare = c.svcs.filter((s) => s.kind === 'mds' && s.up && !s.active);
  if (!spare.length) { await say(title, `It needs a metadata server that isn't busy with another file system. Add one under Services first.`); return; }
  openForm({
    title: 'Add a file system (CephFS)', ok: 'Add', long: true,
    intro: 'A shared folder for ISOs, templates and backups, on every node at once. Guest disks belong in a pool.',
    warn: spare.length < 2 ? 'Only one metadata server is free, so nothing takes over if it fails. Add a second one.' : undefined,
    fields: [
      { k: 'name', label: 'Name', req: true, def: c.fs.length ? '' : 'cephfs', check: (x) => poolName(x) ?? (c.fs.some((f) => f.name === x) || c.pools.some((p) => [`${x}_data`, `${x}_metadata`].includes(p.pool_name)) ? 'That name is taken.' : undefined) },
      { k: 'add', label: 'Add it as storage', type: 'check', def: '1' },
      { k: 'pg', label: 'Placement groups', type: 'number', more: true, def: '128', check: int(8, 32768), help: 'Ceph adjusts this later' },
    ],
    submit: (v) => write<string>('POST', `/nodes/${c.via}/ceph/fs/${enc(v.name)}`, clean({ 'add-storage': v.add ? 1 : 0, pg_num: v.pg })),
  });
}

export async function removeFs(f: Row) {
  const name = String(f.name), title = `Can't remove file system ${name}`;
  const [c, cfgs] = await Promise.all([fresh(title), opt<Row[]>('/storage')]);
  if (!c) return;
  if (!cfgs || c.unread.length) { await say(title, "Couldn't read what uses it."); return; }
  if (!c.fs.some((x) => x.name === name)) { await say(title, 'It is gone already.'); return; }
  const on = storagesOnFs(cfgs, name, c.fs.map((x) => String(x.name))), live = on.filter((s) => !s.disable);
  if (live.length) {
    const { vols, unread } = await contents(live, c.via);
    await say(title, `Storage ${list(live.map((s) => String(s.storage)))} still uses it${vols.length ? `, with ${plural(vols.length, 'file')} on it` : unread.length ? '' : ' (it is empty)'}. Move what you want to keep, take its ISOs out of guests, then turn the storage off (Edit, untick On). After that, run this in a shell on every node:`,
      live.map((s) => `umount ${s.path ?? `/mnt/pve/${s.storage}`}`).join('\n'));
    return;
  }
  // Ceph only removes one that nothing serves, and any spare metadata server would step in.
  const others = c.fs.length > 1, mds = c.svcs.filter((s) => s.kind === 'mds' && s.up).sort((a, b) => Number(a.active) - Number(b.active));
  if (others && mds.length) { await say(title, `Its metadata servers must stop first, and they also stand by for ${list(c.fs.filter((x) => x.name !== name).map((x) => String(x.name)))}, which would stop too. Stop them under Services when that is fine, then remove this one and start them again.`); return; }
  openForm({
    title: `Remove file system ${name}`, ok: 'Remove', long: true, danger: () => true,
    warn: `Every file on it is deleted for good.${mds.length ? ` Its metadata ${mds.length === 1 ? 'server is' : 'servers are'} stopped for this and started again after.` : ''} Make sure it isn't mounted on any node or in any guest.`,
    fields: [
      { k: 'pools', label: 'Remove its pools too', type: 'check', def: '1', help: 'Otherwise they keep using space' },
      ...(on.length ? [{ k: 'config', label: `Remove storage ${on.map((s) => s.storage).join(', ')} from Proxmox too`, type: 'check', def: '1' } as Field] : []),
      typedName(name),
    ],
    submit: async (v, ctx) => {
      const stopped: Svc[] = [];
      try {
        for (const s of mds) { ctx.say(`Stopping metadata server ${s.name}…`); stopped.push(s); await finish(() => power(s.host, 'stop', `mds.${s.name}`), s.host); }
        ctx.say('Removing…');
        await finish(() => write('DELETE', `/nodes/${c.via}/ceph/fs/${enc(name)}?${new URLSearchParams({ 'remove-pools': v.pools ? '1' : '0', 'remove-storages': v.config ? '1' : '0' })}`), c.via);
      } finally {
        for (const s of stopped) { ctx.say(`Starting metadata server ${s.name}…`); await run(`Metadata server ${s.name} didn't start`, () => power(s.host, 'start', `mds.${s.name}`), s.host); }
      }
    },
  });
}

// ---- settings for the whole of Ceph ---------------------------------------------------------------------------------

const FLAGS: Record<string, string> = {
  noout: "Don't move data when an OSD goes down (for planned work on a node)", norebalance: "Don't spread data more evenly", nobackfill: "Don't copy whole placement groups", norecover: "Don't restore missing copies",
  noscrub: 'No quick data checks', 'nodeep-scrub': 'No thorough data checks', noup: "Don't let OSDs join", nodown: "Don't mark silent OSDs as down", noin: "Don't use new or returning OSDs", notieragent: 'No cache tiering', noautoscale: "Don't change the number of placement groups", pause: 'Stop all reads and writes',
};
const ORDER = Object.keys(FLAGS);
export const flagText = (f: Row) => FLAGS[f.name] ?? String(f.description ?? '');
export async function editFlags() {
  const now = await opt<Row[]>('/cluster/ceph/flags', PATIENCE);
  if (!now) { await say("Can't change these", "Couldn't read Ceph's settings."); return; }
  const at = (n: string) => (ORDER.includes(n) ? ORDER.indexOf(n) : 99), fl = [...now].sort((a, b) => at(a.name) - at(b.name)), was = (f: Row) => (f.value && f.value !== '0' ? '1' : '');
  const freezes = (v: Vals) => !!v.pause && !was(now.find((f) => f.name === 'pause') ?? {});
  openForm({
    title: 'Ceph settings for planned work', ok: 'Save', danger: freezes,
    warn: (v) => (freezes(v) ? 'Pause freezes every guest with a disk on Ceph until it is turned off again.' : 'These hold for all of Ceph and stay on until you turn them off. While one is on, Ceph may not repair itself.'),
    fields: [
      ...fl.map((f): Field => ({ k: f.name, label: f.name, type: 'check', def: was(f), help: flagText(f) })),
      { ...typedName('pause'), show: freezes },
    ],
    submit: (v) => {
      const ch = Object.fromEntries(fl.filter((f) => (v[f.name] ? '1' : '') !== was(f)).map((f) => [f.name, v[f.name] ? 1 : 0]));
      return Object.keys(ch).length ? write<string>('PUT', '/cluster/ceph/flags', ch) : Promise.resolve();
    },
  });
}

/** Proxmox VE 9.3 and newer. */
export const mute = (code: string, message: string) => openForm({
  title: 'Mute this warning', ok: 'Mute', intro: `${message}. Muting hides it from Ceph's overall state. It doesn't fix the cause.`,
  fields: [
    { k: 'ttl', label: 'For', type: 'select', options: [['1d', 'a day'], ['1h', 'an hour'], ['1w', 'a week'], ['4w', '4 weeks'], ['', 'until I unmute it']] },
    { k: 'sticky', label: 'Keep it muted even if it gets worse', type: 'check' },
  ],
  submit: async (v) => { await write('PUT', `/cluster/ceph/health-mute/${enc(code)}`, clean({ value: 1, ttl: v.ttl, sticky: v.sticky ? 1 : '' })); },
});
export const unmute = (code: string) => run("Couldn't unmute it", () => write('PUT', `/cluster/ceph/health-mute/${enc(code)}`, { value: 0 }));

/** Restart every service of a kind, one at a time. Proxmox VE 9.3 and newer. */
export function rolling() {
  let plan = '';
  const osd = (v: Vals) => v.kind === 'osd';
  openForm({
    title: 'Restart Ceph services one by one', long: true, ok: (v) => (v.dry ? 'Show the plan' : 'Restart'),
    intro: 'For after an update. Each one is restarted only once the last is back and Ceph says the next can be missed, so guests keep running. Go in this order: monitors, managers, OSDs, metadata servers.',
    warn: (v) => (v.force && !v.dry ? "With this on it carries on although Ceph isn't healthy, and guests may freeze." : undefined),
    danger: (v) => !!v.force && !v.dry,
    fields: [
      { k: 'kind', label: 'Which', type: 'select', options: [['mon', 'Monitors'], ['mgr', 'Managers'], ['osd', 'OSDs'], ['mds', 'Metadata servers']] },
      { k: 'dry', label: 'Only show what would happen', type: 'check', def: '1' },
      { k: 'old', label: 'Only those still on an older version', type: 'check', def: '1', show: osd },
      { k: 'force', label: 'Go on despite Ceph warnings', type: 'check', more: true },
      { k: 'timeout', label: 'Wait for each', unit: 'seconds', type: 'number', more: true, placeholder: "Proxmox's default", check: int(1, 86400) },
    ],
    submit: async (v) => {
      const u = await write<string>('POST', '/cluster/ceph/restart-bulk', clean({ 'service-type': v.kind, 'dry-run': v.dry ? 1 : '', 'only-outdated': osd(v) && v.old ? 1 : '', force: v.force ? 1 : '', timeout: v.timeout }));
      plan = v.dry ? u : '';
      return u;
    },
    done: () => { if (plan) showPlan(plan); },
  });
}
async function showPlan(upid: string) {
  const l = await opt<{ t: string }[]>(`/nodes/${upid.split(':')[1]}/tasks/${enc(upid)}/log?limit=500`);
  await say('What would happen', 'Nothing was restarted.', (l ?? []).map((x) => x.t).join('\n') || 'The plan is in the task log, under Tasks.');
}
