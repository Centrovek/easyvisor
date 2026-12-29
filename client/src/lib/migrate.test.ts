import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
const h = vi.hoisted(() => ({ end: 'OK', log: [] as string[], cluster: { resources: [] as any[] }, writes: [] as any[], live: 0, peak: 0 }));
vi.mock('./cluster.svelte', () => ({ cluster: h.cluster, refresh: async () => {} }));
vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  write: async (_m: string, path: string, params: any) => { if (path.includes('/666/')) throw new Error('500 no'); h.writes.push([path, params]); h.peak = Math.max(h.peak, ++h.live); return 'UPID:n1:x'; },
  waitTask: async () => { await new Promise((r) => setTimeout(r, 1000)); h.live--; return h.end; },
  opt: async (path: string) => (path.includes('/log?') ? h.log.map((t) => ({ t })) : null),
}));
import { check, loadInfo, pickGroups, waitHa, start, closeMigrate, migration, storesFor, whyNotMoved, type Info, type Target, type Opts, showJob, stepsDone } from './migrate.svelte';
import { dialog } from './confirm.svelte';

const vm = (o: object = {}) => ({ type: 'qemu', id: 'qemu/100', vmid: 100, name: 'web', node: 'n1', status: 'running', ...o });
const ct = (o: object = {}) => ({ type: 'lxc', id: 'lxc/200', vmid: 200, name: 'dns', node: 'n1', status: 'running', ...o });
const src = [{ storage: 'local-lvm' }, { storage: 'nas', shared: 1 }];
const info = (o: Partial<Info>): Info => ({ g: vm(), ha: false, pre: { local_disks: [], local_resources: [], 'mapped-resource-info': {} }, cfg: null, src, ...o });
const t: Target = { node: 'n2', stores: [{ storage: 'local-lvm', active: 1, content: 'images,rootdir' }, { storage: 'nas', shared: 1, active: 1, content: 'images' }], conntrack: true };
const o: Opts = { storage: '', force: false, conntrack: true, root: true };
const says = (p: ReturnType<typeof check>, k: string, re: RegExp) => p.notes.some((n) => n.k === k && re.test(n.t));

describe('check: VMs', () => {
  it('moves a running VM live and a stopped one offline', () => {
    expect(check(info({}), t, o)).toMatchObject({ how: 'live', blocked: false, params: { target: 'n2', online: 1 } });
    expect(check(info({ g: vm({ status: 'stopped' }) }), t, o)).toMatchObject({ how: 'offline', params: { target: 'n2' } });
    expect(check(info({ g: vm({ status: 'stopped' }) }), t, o).params).not.toHaveProperty('online');
  });
  it('copies local disks, to another storage if asked, mapping only those', () => {
    const i = info({ pre: { local_disks: [{ volid: 'local-lvm:vm-100-disk-0', size: 32e9 }] } });
    expect(check(i, t, o).params).toEqual({ target: 'n2', online: 1, 'with-local-disks': 1 });
    expect(check(i, t, { ...o, storage: 'fast' }).params).toMatchObject({ targetstorage: 'local-lvm:fast' });
    expect(check(info({}), t, { ...o, storage: 'fast' }).params).not.toHaveProperty('targetstorage');
  });
  it('needs a target storage when the target lacks the current one', () => {
    const i = info({ pre: { local_disks: [{ volid: 'zfs1:vm-100-disk-0' }], not_allowed_nodes: { n2: { unavailable_storages: ['zfs1'] } } } });
    expect(says(check(i, t, o), 'b', /pick a target storage/)).toBe(true);
    expect(check(i, t, { ...o, storage: 'local-lvm' })).toMatchObject({ blocked: false, params: { targetstorage: 'zfs1:local-lvm' } });
    expect(check({ ...i, ha: true }, t, { ...o, storage: 'local-lvm' }).blocked).toBe(true);
  });
  it('warns about snapshots Proxmox can’t copy, by storage type', () => {
    const go = (type: string, status: string, disk: object = {}) => check(info({ g: vm({ status }), src: [{ storage: 's', type }], pre: { local_disks: [{ volid: 's:vm-100-disk-0', referenced_in_snapshot: { before: 1 }, ...disk }] } }), { ...t, stores: [{ storage: 's' }] }, o);
    expect(says(go('lvmthin', 'stopped'), 'b', /snapshots \(before\) from s; delete/)).toBe(true);
    expect(go('lvmthin', 'running').blocked).toBe(true);
    expect(go('lvmthin', 'stopped', { is_vmstate: 1 }).blocked).toBe(false);
    expect(go('lvmthin', 'stopped', { referenced_in_snapshot: undefined }).blocked).toBe(false);
    expect(go('dir', 'stopped').blocked).toBe(false);
    expect(says(go('dir', 'running'), 'b', /shut it down/)).toBe(true);
    expect(go('zfspool', 'stopped')).toMatchObject({ blocked: false });
    expect(says(go('zfspool', 'running'), 'w', /unless those disks are replicated/)).toBe(true);
  });
  it('believes the node over the cluster list about whether it runs', () => {
    expect(check(info({ g: vm({ status: 'stopped' }), pre: { running: 1 } }), t, o)).toMatchObject({ how: 'live', params: { online: 1 } });
    expect(check(info({ pre: { running: 0 } }), t, o).params).not.toHaveProperty('online');
  });
  it('blocks on a local ISO but not on a cloud-init drive', () => {
    expect(check(info({ pre: { local_disks: [{ volid: 'local:iso/a.iso', cdrom: 1 }] } }), t, o).blocked).toBe(true);
    expect(check(info({ pre: { local_disks: [{ volid: 'local-lvm:vm-100-cloudinit', cdrom: 1 }] } }), t, o).blocked).toBe(false);
  });
  it('lets only root move a stopped VM with local devices, when asked', () => {
    const pre = { local_resources: ['usb0'] };
    const off = info({ g: vm({ status: 'stopped' }), pre });
    expect(check(off, t, o)).toMatchObject({ blocked: true, forceable: true });
    expect(check(off, t, { ...o, force: true })).toMatchObject({ blocked: false, params: { force: 1 } });
    expect(check(off, t, { ...o, force: true, root: false })).toMatchObject({ blocked: true, forceable: false });
    expect(check(info({ pre }), t, { ...o, force: true })).toMatchObject({ blocked: true, forceable: false });
  });
  it('handles mapped devices', () => {
    const pre = (live: number) => ({ local_resources: ['hostpci0'], 'mapped-resource-info': { hostpci0: { 'live-migration': live } } });
    expect(check(info({ pre: pre(0) }), t, o).blocked).toBe(true);
    expect(check(info({ pre: pre(1) }), t, o).blocked).toBe(false);
    expect(check(info({ g: vm({ status: 'stopped' }), pre: { ...pre(0), not_allowed_nodes: { n2: { 'unavailable-resources': ['hostpci0'] } } } }), t, o).blocked).toBe(true);
  });
  it('hands over connection tracking only when both nodes can', () => {
    const i = info({ pre: { 'has-dbus-vmstate': 1 } });
    expect(check(i, t, o).params).toMatchObject({ 'with-conntrack-state': 1 });
    expect(check(i, { ...t, conntrack: false }, o).params).not.toHaveProperty('with-conntrack-state');
    expect(check(i, t, { ...o, conntrack: false }).params).not.toHaveProperty('with-conntrack-state');
  });
  it('blocks locked guests, unreadable ones, the same node, and HA rules', () => {
    expect(check(info({ g: vm({ lock: 'backup' }) }), t, o).blocked).toBe(true);
    expect(check(info({ pre: null }), t, o).blocked).toBe(true);
    expect(check(info({ g: vm({ node: 'n2' }) }), t, o).blocked).toBe(true);
    expect(says(check(info({ pre: { not_allowed_nodes: { n2: { 'blocking-ha-resources': [{ sid: 'vm:101', cause: 'resource-affinity' }] } } } }), t, o), 'b', /apart from vm:101/)).toBe(true);
  });
});

describe('check: containers', () => {
  const c = (cfg: any, g = ct()) => info({ g, cfg, pre: null });
  it('restarts a running container, and says so', () => {
    const p = check(c({ rootfs: 'nas:200/vm-200-disk-0.raw,size=8G' }), t, o);
    expect(p).toMatchObject({ how: 'restart', blocked: false, params: { target: 'n2', restart: 1 } });
    expect(says(p, 'w', /starts again/)).toBe(true);
    expect(check(c({ rootfs: 'nas:x' }, ct({ status: 'stopped' })), t, o).params).toEqual({ target: 'n2' });
  });
  it('blocks on snapshots unless its root disk is shared or on ZFS', () => {
    const go = (type: string, shared?: number, snaps = ['a']) => check({ ...c({ rootfs: 's:vm-200-disk-0' }), snaps, src: [{ storage: 's', type, shared }] }, { ...t, stores: [{ storage: 's' }] }, o).blocked;
    expect([go('lvmthin'), go('dir'), go('zfspool'), go('btrfs'), go('rbd', 1), go('lvmthin', 0, [])]).toEqual([true, true, false, false, false, false]);
  });
  it('maps its local storage with its own parameter name', () => {
    expect(check(c({ rootfs: 'local-lvm:vm-200-disk-0', mp0: 'nas:x,mp=/data' }), t, { ...o, storage: 'fast' }).params).toMatchObject({ 'target-storage': 'local-lvm:fast' });
  });
  it('blocks on a folder of the node unless it is marked shared, and on missing storage', () => {
    expect(check(c({ rootfs: 'nas:x', mp0: '/srv/x,mp=/x' }), t, o).blocked).toBe(true);
    expect(check(c({ rootfs: 'nas:x', mp0: '/srv/x,mp=/x,shared=1' }), t, o).blocked).toBe(false);
    expect(check(c({ rootfs: 'zfs1:x' }), t, o).blocked).toBe(true);
  });
  it('says what it cannot check instead of calling hidden storage missing', () => {
    const p = check({ ...c({ rootfs: 'zfs1:x' }), src: [], hidden: ['zfs1'] }, t, o);
    expect(p.blocked).toBe(false);
    expect(p.notes.some((n) => /Can’t check its storage \(zfs1\)/.test(n.t))).toBe(true);
  });
  it('gives the missing right as the only reason', () => {
    const p = check({ ...c({ rootfs: 'nas:x' }), no: 'You need VM.Migrate on guest 101.' }, t, o);
    expect(p.blocked).toBe(true);
    expect(p.notes.map((n) => n.t)).toEqual(['You need VM.Migrate on guest 101.']);
  });
  it('reads the hyphenated names containers use', () => {
    const i = { ...c({ rootfs: 'nas:x' }), pre: { 'not-allowed-nodes': { n2: { 'blocking-ha-resources': [{ sid: 'ct:201' }] } } } };
    expect(check(i, t, o).blocked).toBe(true);
  });
});

describe('guests from several nodes', () => {
  const n = (node: string, status = 'online') => ({ type: 'node', id: 'node/' + node, node, status });
  const gs = [vm({ tags: 'web;prod', pool: 'shop' }), ct(), ct({ id: 'lxc/201', vmid: 201, name: 'mail', node: 'n3', status: 'stopped' }), vm({ id: 'qemu/300', vmid: 300, name: 'lost', node: 'n4' })];
  const ids = (only: any, q = '') => pickGroups(gs, [n('n1'), n('n2'), n('n3'), n('n4', 'offline')], only, q).map((x) => [x.node, ...x.guests.map((g) => g.vmid)]);

  it('lists them by node, without empty and offline nodes', () => {
    expect(ids('all')).toEqual([['n1', 100, 200], ['n3', 201]]);
  });
  it('filters by kind and by every word typed', () => {
    expect(ids('vm')).toEqual([['n1', 100]]);
    expect(ids('ct')).toEqual([['n1', 200], ['n3', 201]]);
    expect(ids('run')).toEqual([['n1', 100, 200]]);
    expect(ids('all', 'PROD shop')).toEqual([['n1', 100]]);
    expect(ids('all', 'n3')).toEqual([['n3', 201]]);
    expect(ids('all', 'prod mail')).toEqual([]);
  });
  it('leaves guests alone that are on the target, without asking Proxmox about them', async () => {
    const [i] = await loadInfo([vm({ node: 'n2' })], 'n2');
    expect(check(i, t, o)).toMatchObject({ already: true, blocked: true, notes: [], params: {} });
    expect(check(info({}), t, o).already).toBe(false);
  });
});

it('offers only storages that hold every kind being moved', () => {
  expect(storesFor(t, [vm()]).map((s) => s.storage)).toEqual(['local-lvm', 'nas']);
  expect(storesFor(t, [vm(), ct()]).map((s) => s.storage)).toEqual(['local-lvm']);
});

describe('running the moves', () => {
  beforeEach(() => { vi.useFakeTimers(); h.writes.length = 0; h.live = h.peak = 0; h.cluster.resources = []; closeMigrate(); dialog.current = null; });
  afterEach(() => vi.useRealTimers());
  const move = (vmid: number) => { const i = info({ g: vm({ vmid, id: 'qemu/' + vmid, name: 'g' + vmid }) }); return { info: i, plan: check(i, t, o) }; };

  it('runs no more than asked at once, and one failure does not stop the others', async () => {
    const p = start('n2', [move(1), move(666), move(2), move(3)], 2);
    const job = migration.view!;
    await vi.runAllTimersAsync(); await p;
    expect(h.peak).toBe(2);
    expect(h.writes.map((w) => w[0])).toEqual([1, 2, 3].map((x) => `/nodes/n1/qemu/${x}/migrate`));
    expect(job.steps.map((s) => s.state)).toEqual(['done', 'failed', 'done', 'done']);
    expect(migration.jobs).toEqual([]);
  });
  it('starts each move on the guest’s own node', async () => {
    const m = (vmid: number, node: string) => { const i = info({ g: vm({ vmid, id: 'qemu/' + vmid, node }) }); return { info: i, plan: check(i, t, o) }; };
    const p = start('n2', [m(1, 'n1'), m(2, 'n3')], 1);
    await vi.runAllTimersAsync(); await p;
    expect(h.writes.map((w) => w[0])).toEqual(['/nodes/n1/qemu/1/migrate', '/nodes/n3/qemu/2/migrate']);
  });
  it('does not start a guest that moved while it waited', async () => {
    h.cluster.resources = [vm({ vmid: 1, id: 'qemu/1', node: 'n2' }), vm({ vmid: 2, id: 'qemu/2', node: 'n3' })];
    const p = start('n2', [move(1), move(2)], 1);
    const job = migration.view!;
    await vi.runAllTimersAsync(); await p;
    expect(h.writes).toEqual([]);
    expect(job.steps.map((s) => s.state)).toEqual(['done', 'failed']);
    expect(job.steps[1].msg).toMatch(/moved to n3/);
  });
  it('gives the reason from the task log', async () => {
    h.end = 'migration aborted';
    h.log = ["2026-12-23 11:11:11 can't migrate local disk 'local-lvm:vm-1-disk-0': non-migratable snapshot exists", "2026-12-23 11:11:11 ERROR: Problem found while scanning volumes - can't migrate VM - check log", 'TASK ERROR: migration aborted'];
    const p = start('n2', [move(1)], 1);
    const job = migration.view!;
    await vi.runAllTimersAsync(); await p;
    h.end = 'OK';
    expect(job.steps[0]).toMatchObject({ state: 'failed', msg: "can't migrate local disk 'local-lvm:vm-1-disk-0': non-migratable snapshot exists" });
    expect(whyNotMoved(['2026-12-23 11:11:11 ERROR: migration aborted (duration 00:00:02): no route to host'], 'migration aborted')).toBe('no route to host');
    expect(whyNotMoved([], 'migration aborted')).toBe('migration aborted');
  });
  it('can leave the rest unstarted', async () => {
    const p = start('n2', [move(1), move(2)], 1);
    const job = migration.view!; job.stop = true;
    await vi.runAllTimersAsync(); await p;
    expect(job.steps.map((s) => s.state)).toEqual(['done', 'skipped']);
  });
  it('shows failures at the end when the box was closed', async () => {
    const p = start('n2', [move(666)], 1);
    closeMigrate();
    await vi.runAllTimersAsync();
    expect(dialog.current?.title).toBe("1 of 1 didn't move to n2");
    dialog.resolve?.(false); await p;
  });
  it('keeps the outcome when the box was closed, until someone looks', async () => {
    const p = start('n2', [move(1), move(2)], 2);
    closeMigrate();
    await vi.runAllTimersAsync(); await p;
    expect(dialog.current).toBeNull();
    expect(migration.jobs).toHaveLength(1);
    expect(stepsDone(migration.jobs[0])).toBe(2);
    showJob(migration.jobs[0]);
    expect(migration.jobs).toEqual([]);
    expect(migration.view?.finished).toBe(true);
  });
  it('waits for HA to do the move, and notices when it does not', async () => {
    h.cluster.resources = [vm({ hastate: 'migrate' })];
    let r = waitHa(100, 'n2');
    await vi.advanceTimersByTimeAsync(120_000); // longer than the grace time, but HA is on it
    h.cluster.resources = [vm({ node: 'n2', hastate: 'started' })];
    await vi.advanceTimersByTimeAsync(5000);
    expect(await r).toBe('OK');
    h.cluster.resources = [vm({ hastate: 'started' })];
    r = waitHa(100, 'n2');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await r).toMatch(/still on n1/);
  });
});
