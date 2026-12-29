import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ApiError, get, setTransport } from './api';
import { awake, cluster } from './cluster.svelte';
import { readCeph, type Ceph } from './ceph';
import { foundOsds } from './cephrules';
import { nodeDialog } from './power';

const HANG = Symbol('hang');
let answers: Record<string, unknown>;
let open = 0;
const node = (name: string, status: string) => ({ type: 'node', id: `node/${name}`, node: name, status });
beforeEach(() => {
  vi.useFakeTimers();
  open = 0;
  setTransport((_m, path, init) => new Promise((ok, no) => {
    const a = answers[path.split('?')[0]];
    if (a !== HANG) return ok(typeof a === 'string' ? { status: 500, json: { message: a } } : { status: 200, json: { data: a ?? [] } });
    open++;
    init.signal?.addEventListener('abort', () => { open--; no(new Error('aborted')); });
  }));
  cluster.resources = [node('n1', 'unknown'), node('n2', 'online'), node('n3', 'offline')];
});
afterEach(() => { vi.useRealTimers(); });

const mon = [{ name: 'n1', host: 'n1', quorum: 1 }, { name: 'n2', host: 'n2', quorum: 1 }];
const DOWN = { health: { status: 'HEALTH_WARN', checks: { OSD_DOWN: { detail: [{ message: 'osd.1 (root=default,host=n2) is down' }] } } }, osdmap: { num_osds: 2, num_up_osds: 1 } };
const disks = { '/nodes/n1/disks/list': [{ devpath: '/dev/sdb', osdid: 0, type: 'ssd' }, { devpath: '/dev/sda', osdid: -1 }], '/nodes/n2/disks/list': [{ devpath: '/dev/sdb', 'osdid-list': ['1'], type: 'ssd' }] };
const run = async (early?: (c: Ceph) => void) => { const p = readCeph(early); await vi.advanceTimersByTimeAsync(60000); return (await p)!; };

test('a request with a limit ends by itself and lets go of its connection', async () => {
  answers = { '/x': HANG };
  const p = get('/x', 10).catch((e) => e);
  await vi.advanceTimersByTimeAsync(9000);
  expect(open).toBe(1);
  await vi.advanceTimersByTimeAsync(1000);
  const e = await p;
  expect([e instanceof ApiError, e.status, open]).toEqual([true, 0, 0]);
});

test('a node in an unknown state is asked too, after the online ones; one that is off is not', () => { expect(awake()).toEqual(['n2', 'n1']); });

test('a list of disks that hangs leaves the rest, and the disks come from the nodes', async () => {
  answers = { '/nodes/n1/ceph/status': DOWN, '/nodes/n2/ceph/status': DOWN, '/nodes/n2/ceph/mon': mon, '/nodes/n1/ceph/mon': mon, '/nodes/n1/ceph/osd': HANG, '/nodes/n2/ceph/osd': HANG, ...disks };
  const seen: Ceph[] = [];
  const c = await run((x) => seen.push(x));
  expect(c).toMatchObject({ state: 'ok', unread: ['OSDs'], waiting: false, osds: [] });
  expect(c.svcs).toHaveLength(2);
  expect(c.found.map((o) => [o.name, o.host, o.up])).toEqual([['osd.0', 'n1', true], ['osd.1', 'n2', false]]);
  expect(seen[0]).toMatchObject({ waiting: true, unread: ['OSDs'] });
  expect(seen.at(-1)!.found).toHaveLength(2);
  expect(open).toBe(0);
});

test('one node that hangs does not hide the answer of another', async () => {
  answers = { '/nodes/n1/ceph/status': HANG, '/nodes/n2/ceph/status': DOWN, '/nodes/n2/ceph/osd': { root: {} } };
  expect(await run()).toMatchObject({ state: 'ok', via: 'n2', unread: [] });
});

test('when Ceph is silent altogether, its services and disks can still be started', async () => {
  answers = { '/nodes/n1/ceph/status': HANG, '/nodes/n2/ceph/status': HANG, '/nodes/n1/ceph/mon': HANG, '/nodes/n2/ceph/mon': mon, ...disks };
  const c = await run();
  expect([c.state, c.svcs.length, c.unread]).toEqual(['down', 2, []]);
  expect(c.found.map((o) => o.up)).toEqual([null, null]);
});

test('a node that hangs in a cluster without Ceph does not make it look broken', async () => {
  answers = { '/nodes/n1/ceph/status': HANG, '/nodes/n2/ceph/status': 'pveceph configuration not initialized' };
  expect((await run()).state).toBe('none');
});

test('an OSD is only called running when the numbers prove it', () => {
  const d = { n1: [{ osdid: 0 }], n2: [{ osdid: 1 }], n3: null };
  expect(foundOsds(d, { health: { checks: {} }, osdmap: { num_osds: 2, num_up_osds: 1 } }).map((o) => o.up)).toEqual([null, null]); // one is down and out, which Ceph doesn't name
  expect(foundOsds(d, { health: { checks: {} }, osdmap: { num_osds: 2, num_up_osds: 2 } }).map((o) => o.up)).toEqual([true, true]);
  expect(foundOsds({}, DOWN)).toEqual([{ id: 1, name: 'osd.1', host: 'n2', cls: '', up: false }]);
});

test('restarting a node in an unknown state says what is not known', () => {
  const f = nodeDialog('reboot', 'n1', { guests: [], haGuests: [], policy: 'conditional', osds: [], nodesOnline: 3, nodesTotal: 3, local: false, guestsUnknown: true, osdsUnknown: true }).facts!.map((x) => x.t).join('\n');
  expect(f).toMatch(/which guests run/);
  expect(f).toMatch(/Ceph/);
  expect(f).not.toMatch(/No running guests/);
});
