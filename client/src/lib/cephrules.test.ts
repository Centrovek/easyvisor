import { describe, it, expect } from 'vitest';
import { absorbBlock, atLeast, copiesNote, ecError, holding, hostsOf, keepsToClass, losingService, networkOf, pgsOf, poolChanges, poolName, removeOsdPlan, roomWithout, ruleClasses, servicesOf, shortVer, stateOf, storagesOn, storagesOnFs, type Osd, type Svc } from './cephrules';

const GB = 1e9;
const osd = (id: number, host: string, o: Record<string, unknown> = {}) => ({ id, name: `osd.${id}`, type: 'osd', status: 'up', in: 1, host, device_class: 'ssd', total_space: 100 * GB, bytes_used: 30 * GB, ...o });
const tree = (...hosts: [string, ReturnType<typeof osd>[]][]) => ({ root: { children: [{ type: 'root', name: 'default', children: hosts.map(([name, children]) => ({ type: 'host', name, children })) }] } });
const pg = (o: Record<string, number>) => pgsOf({ pgmap: { pgs_by_state: Object.entries(o).map(([state_name, count]) => ({ state_name, count })) } });
const one = (o: Record<string, unknown> = {}): Osd => hostsOf(tree(['n1', [osd(0, 'n1', o)]]))[0].osds[0];
const blocked = (p: object) => ('block' in p ? String(p.block) : '');

describe('the OSD tree', () => {
  it('finds nodes under racks, and counts an OSD once when two roots list it', () => {
    const rack = { type: 'rack', name: 'r1', children: [{ type: 'host', name: 'n10', children: [osd(3, 'n10')] }] };
    const t = { root: { children: [{ type: 'root', name: 'default', children: [rack, { type: 'host', name: 'n2', children: [osd(1, 'n2')] }] }, { type: 'root', name: 'fast', children: [{ type: 'host', name: 'n2', children: [osd(1, 'n2')] }] }] } };
    expect(hostsOf(t).map((h) => [h.name, h.osds.map((o) => o.id)])).toEqual([['n2', [1]], ['n10', [3]]]);
  });
  it('is empty without a tree', () => { expect(hostsOf(null)).toEqual([]); expect(hostsOf({})).toEqual([]); });
});

it('tells why Ceph gives no answer', () => {
  expect(stateOf('500 binary not installed: /usr/bin/ceph-mon')).toBe('missing');
  expect(stateOf('500 pveceph configuration not initialized')).toBe('uninit');
  expect(stateOf('500 rados_connect failed - No such file or directory')).toBe('down');
  expect(stateOf('500 got timeout')).toBe('down');
  expect(stateOf('403 Permission check failed (/, Sys.Audit)')).toBe('error');
});

describe('placement groups', () => {
  it('sorts states', () => {
    expect(pg({ 'active+clean': 30, 'active+clean+scrubbing': 1, 'active+undersized+degraded+remapped+backfilling': 2, 'undersized+degraded+peered': 1 }))
      .toEqual({ total: 34, clean: 31, moving: 2, short: 3, lost: 1, full: false, known: true });
    expect(pg({ 'active+remapped+backfill_toofull': 1 })).toMatchObject({ moving: 1, full: true });
    expect(pg({ 'stale+active+clean': 1 }).lost).toBe(1);
  });
  it('knows which ones only wait for a moment', () => {
    expect(pg({ 'remapped+peering': 1, 'active+clean': 32 })).toMatchObject({ lost: 1, passing: 1 });
    expect(pg({ unknown: 3, 'creating+peering': 1 })).toMatchObject({ lost: 4, passing: 4 });
    expect(pg({ 'down+peering': 1, peering: 2 })).toMatchObject({ lost: 3, passing: 2 });
  });
  it('says so when nothing could be read', () => expect(pgsOf(null).known).toBe(false));
});

describe('destroying an OSD', () => {
  const clean = pg({ 'active+clean': 33 });
  const no = { safe: false }, ok = { safe: true };
  it('refuses while it is in use', () => expect(blocked(removeOsdPlan(one(), clean, no, ok, []))).toMatch(/Take osd.0 out first/));
  it('allows one Ceph says is safe, even while in', () => expect(removeOsdPlan(one(), clean, ok, ok, [])).toHaveProperty('facts'));
  it('waits for copying to finish, and says what holds it up', () => {
    const moving = pg({ 'active+clean': 30, 'active+remapped+backfilling': 3 });
    expect(blocked(removeOsdPlan(one({ in: 0 }), moving, no, ok, []))).toMatch(/still copying/);
    expect(blocked(removeOsdPlan(one({ in: 0 }), moving, no, ok, ['nobackfill']))).toMatch(/nobackfill/);
    expect(blocked(removeOsdPlan(one({ in: 0, status: 'down' }), moving, null, null, []))).toMatch(/still copying/);
  });
  it('never allows it while data is unavailable, whatever Ceph said a moment ago', () => {
    const lost = pg({ 'active+clean': 32, down: 1 });
    expect(blocked(removeOsdPlan(one({ in: 0, status: 'down' }), lost, null, null, []))).toMatch(/only copy/);
    expect(blocked(removeOsdPlan(one({ in: 0 }), lost, ok, ok, []))).toMatch(/only copy/);
  });
  it('refuses when the state of the data is unknown', () => expect(blocked(removeOsdPlan(one({ in: 0, status: 'down' }), pgsOf({}), null, null, []))).toMatch(/Couldn't read/));
  it('lets a dead disk be replaced on a small cluster, where the copies can only come back on the new one', () => {
    const p = removeOsdPlan(one({ in: 0, status: 'down' }), pg({ 'active+undersized+degraded': 33 }), null, null, []);
    expect(p).toEqual({ facts: [{ k: 'w', t: expect.stringMatching(/33 placement groups are missing a copy/) }] });
  });
  it('refuses a running one that Ceph needs, or cannot vouch for', () => {
    expect(blocked(removeOsdPlan(one({ in: 0 }), clean, no, no, []))).toMatch(/can't do without/);
    expect(blocked(removeOsdPlan(one({ in: 0 }), clean, null, null, []))).toMatch(/can't do without/);
  });
});

describe("whether other nodes can take over a node's OSDs", () => {
  const rule = (name: string, cls: string, type = 'host') => `rule ${name} {\n\tid 0\n\tstep take default${cls ? ` class ${cls}` : ''}\n\tstep chooseleaf firstn 0 type ${type}\n\tstep emit\n}\n`;
  const t = (n: number, o: Record<string, unknown> = {}) => hostsOf(tree(...['a', 'b', 'c', 'd'].slice(0, n).map((h, i) => [h, [osd(i, h, o)]] as [string, ReturnType<typeof osd>[]])));
  const pool = (x: object = {}) => ({ pool_name: 'vms', size: 3, type: 'replicated', crush_rule_name: 'r', bytes_used: 10, ...x });
  it('needs another node for every copy', () => {
    expect(absorbBlock('a', t(4), [pool()], rule('r', ''))).toBe('');
    expect(absorbBlock('a', t(3), [pool()], rule('r', ''))).toMatch(/vms keeps 3 copies.*only 2 other nodes/);
    expect(absorbBlock('a', t(3), [pool({ size: 2 })], rule('r', ''))).toBe('');
    expect(absorbBlock('x', t(3), [pool()], '')).toBe('');
  });
  it('counts disks when a rule only asks for different disks', () => expect(absorbBlock('a', hostsOf(tree(['a', [osd(0, 'a')]], ['b', [osd(1, 'b'), osd(2, 'b'), osd(3, 'b')]])), [pool()], rule('r', '', 'osd'))).toBe(''));
  it('needs the right kind of disk, that runs', () => {
    expect(absorbBlock('a', t(4), [pool()], rule('r', 'ssd'))).toBe('');
    const mixed = hostsOf(tree(['a', [osd(0, 'a')]], ['b', [osd(1, 'b')]], ['c', [osd(2, 'c')]], ['d', [osd(3, 'd', { device_class: 'hdd' })]]));
    expect(absorbBlock('a', mixed, [pool()], rule('r', 'ssd'))).toMatch(/only 2 other nodes have suitable/); expect(absorbBlock('a', mixed, [pool()], rule('r', ''))).toBe('');
    expect(absorbBlock('a', hostsOf(tree(['a', [osd(0, 'a')]], ['b', [osd(1, 'b')]], ['c', [osd(2, 'c')]], ['d', [osd(3, 'd', { status: 'down' })]])), [pool()], '')).toMatch(/only 2/);
  });
  it('needs room on every node that gets a copy', () => {
    expect(absorbBlock('a', t(4, { bytes_used: 70 * GB }), [pool()], rule('r', ''))).toMatch(/too full/);
    const uneven = hostsOf(tree(['a', [osd(0, 'a', { bytes_used: 60 * GB })]], ['b', [osd(1, 'b', { bytes_used: 60 * GB })]], ['c', [osd(2, 'c', { bytes_used: 60 * GB })]], ['d', [osd(3, 'd', { bytes_used: 60 * GB, total_space: 9000 * GB })]]));
    expect(absorbBlock('a', uneven, [pool({ size: 2 })], '')).toBe(''); expect(absorbBlock('a', uneven, [pool()], '')).toBe('');
    expect(absorbBlock('a', hostsOf(tree(...['a', 'b', 'c', 'd'].map((h, i) => [h, [osd(i, h, { bytes_used: 65 * GB, total_space: (h === 'd' ? 9000 : 100) * GB })]] as [string, ReturnType<typeof osd>[]]))), [pool()], '')).toMatch(/too full/);
  });
});

describe('room for an OSD\'s data', () => {
  const room = (t: object, id: number, copies: number, byClass = true) => { const h = hostsOf(t); return roomWithout(h.flatMap((x) => x.osds).find((o) => o.id === id)!, h, copies, byClass); };
  it('looks at the other nodes when there is one to spare', () => {
    const t = tree(['a', [osd(0, 'a')]], ['b', [osd(1, 'b')]], ['c', [osd(2, 'c')]], ['d', [osd(3, 'd')]]);
    expect(room(t, 0, 3)).toBe('ok');
    expect(room(t, 0, 4)).toBe('none');
  });
  it('must stay on the node when every node holds a copy', () => {
    expect(room(tree(['a', [osd(0, 'a'), osd(9, 'a')]], ['b', [osd(1, 'b')]], ['c', [osd(2, 'c')]]), 0, 3)).toBe('ok');
    expect(room(tree(['a', [osd(0, 'a'), osd(9, 'a', { bytes_used: 70 * GB })]], ['b', [osd(1, 'b')]], ['c', [osd(2, 'c')]]), 0, 3)).toBe('tight');
  });
  it('ignores disks that are down, out or of another class', () => {
    for (const o of [{ status: 'down' }, { in: 0 }, { device_class: 'hdd' }]) expect(room(tree(['a', [osd(0, 'a'), osd(9, 'a', o)]], ['b', [osd(1, 'b')]], ['c', [osd(2, 'c')]]), 0, 3)).toBe('none');
  });
  it('counts disks of another class when no pool keeps to one', () => {
    const t = tree(['a', [osd(3, 'a', { device_class: 'hdd' }), osd(0, 'a')]], ['b', [osd(1, 'b')]], ['c', [osd(2, 'c')]]);
    expect(room(t, 3, 3, false)).toBe('ok');
    expect(room(t, 3, 3)).toBe('none');
  });
  it('reads from the data map which rules keep to a class', () => {
    const rules = ruleClasses('# rules\nrule replicated_rule {\n\tid 0\n\ttype replicated\n\tstep take default\n\tstep chooseleaf firstn 0 type host\n\tstep emit\n}\nrule only-ssd {\n\tid 1\n\tstep take default class ssd\n\tstep emit\n}\n\n# end crush map\n');
    expect(rules).toEqual({ replicated_rule: [], 'only-ssd': ['ssd'] });
    const any = { crush_rule_name: 'replicated_rule' }, ssd = { crush_rule_name: 'only-ssd' }, hdd = one({ device_class: 'hdd' });
    expect(keepsToClass(one(), [any], rules)).toBe(false);
    expect(keepsToClass(one(), [any, ssd], rules)).toBe(true);
    expect(keepsToClass(hdd, [any, ssd], rules)).toBe(false);
    expect(keepsToClass(hdd, [any, { crush_rule_name: 'new' }], rules)).toBe(true);
    expect(keepsToClass(hdd, null, rules)).toBe(true);
  });
  it('does not mind an empty one', () => expect(room(tree(['a', [osd(0, 'a', { bytes_used: 0 })]]), 0, 3)).toBe('ok'));
});

describe('losing a service', () => {
  const mon = (name: string, quorum = true): Svc => servicesOf([{ name, host: name, quorum }], null, null)[0];
  const mgr = (name: string, state: string): Svc => servicesOf(null, [{ name, host: name, state }], null)[0];
  const mds = (name: string, state: string): Svc => servicesOf(null, null, [{ name, host: name, state, fs_name: 'cephfs' }])[0];
  it('keeps a majority of monitors', () => {
    const three = [mon('a'), mon('b'), mon('c')];
    expect(losingService(three[0], three, 'stop', 0)).toMatchObject({ hard: false, facts: [{ k: 'w' }] });
    expect(losingService(three[0], three, 'destroy', 0).block).toBeUndefined();
    const oneDown = [mon('a'), mon('b'), mon('c', false)];
    expect(losingService(oneDown[0], oneDown, 'stop', 0)).toMatchObject({ hard: true, facts: [{ k: 'b' }] });
    expect(losingService(oneDown[0], oneDown, 'destroy', 0).block).toMatch(/majority/);
    expect(losingService(oneDown[2], oneDown, 'destroy', 0).block).toBeUndefined();
    const five = [...three, mon('d'), mon('e')];
    expect(losingService(five[0], five, 'stop', 0).facts).toEqual([]);
  });
  it('never removes the last monitor', () => expect(losingService(mon('a'), [mon('a')], 'destroy', 0).block).toMatch(/only monitor/));
  it('needs another running manager', () => {
    const a = mgr('a', 'active');
    expect(losingService(a, [a, mgr('b', 'standby')], 'destroy', 0).block).toBeUndefined();
    expect(losingService(a, [a, mgr('b', 'unknown')], 'destroy', 0).block).toMatch(/only running manager/);
  });
  it('needs a standby for a metadata server in use', () => {
    const a = mds('a', 'up:active');
    expect(losingService(a, [a], 'destroy', 1).block).toMatch(/no standby/);
    expect(losingService(a, [a], 'stop', 1).hard).toBe(true);
    expect(losingService(a, [a, mds('b', 'up:standby')], 'destroy', 1).block).toBeUndefined();
  });
  it('reads the states', () => expect([mds('a', 'up:active').role, mds('a', 'up:standby').role, mds('a', 'unknown').up, mgr('a', 'unknown').role]).toEqual(['active for cephfs', 'standby', false, 'stopped']));
});

describe('pools', () => {
  const p = { pool_name: 'evpool', type: 'replicated', size: 3, min_size: 2, pg_num: 32, pg_autoscale_mode: 'on', crush_rule: 0, crush_rule_name: 'replicated_rule', application_metadata: { rbd: {} }, target_size_ratio: 0.5 };
  const same = { size: '3', min_size: '2', pg_num: '32', pg_autoscale_mode: 'on', crush_rule: 'replicated_rule', application: 'rbd', target_size_ratio: '0.5', target_size: '', pg_num_min: '' };
  it('sends nothing when nothing changed', () => expect(poolChanges(p, same)).toEqual({}));
  it('sends only the change, and 0 to clear', () => {
    expect(poolChanges(p, { ...same, min_size: '1' })).toEqual({ min_size: '1' });
    expect(poolChanges(p, { ...same, target_size_ratio: '' })).toEqual({ target_size_ratio: 0 });
    expect(poolChanges(p, { ...same, size: '' })).toEqual({});
  });
  it('warns about risky copies', () => {
    expect(copiesNote(3, 2, 3)).toBe('');
    expect(copiesNote(2, 1, 3)).toMatch(/lose data/);
    expect(copiesNote(3, 3, 3)).toMatch(/freeze/);
    expect(copiesNote(3, 2, 2)).toMatch(/Only 2 nodes/);
  });
  it('finds the storages on it, data pools too, but not those of another cluster', () => {
    const c = [{ storage: 'a', type: 'rbd', pool: 'evpool' }, { storage: 'b', type: 'rbd', pool: 'evpool', monhost: '1.2.3.4' }, { storage: 'c', type: 'rbd', pool: 'x', 'data-pool': 'evpool' }, { storage: 'd', type: 'rbd' }];
    expect(storagesOn(c, 'evpool').map((x) => x.storage)).toEqual(['a', 'c']);
    expect(storagesOn(c, 'rbd').map((x) => x.storage)).toEqual(['d']);
  });
  it('finds the storages of a file system', () => {
    const c = [{ storage: 'a', type: 'cephfs' }, { storage: 'b', type: 'cephfs', 'fs-name': 'two' }];
    expect(storagesOnFs(c, 'one', ['one', 'two']).map((x) => x.storage)).toEqual(['a']);
    expect(storagesOnFs(c, 'two', ['one', 'two']).map((x) => x.storage)).toEqual(['b']);
  });
  it('checks names and erasure coding', () => {
    expect(poolName('vm-pool')).toBeUndefined();
    for (const x of ['a b', 'a/b', '.mgr']) expect(poolName(x)).toBeTruthy();
    expect(ecError('2', '1', 'host', 3, 3)).toBeUndefined();
    expect(ecError('4', '2', 'host', 3, 12)).toMatch(/Needs 6 nodes/);
    expect(ecError('4', '2', 'osd', 3, 12)).toBeUndefined();
  });
});

it('knows which settings hold up copying', () => expect(holding([{ name: 'noout', value: 1 }, { name: 'norebalance', value: 1 }, { name: 'nobackfill', value: 0 }])).toEqual(['norebalance']));
it('works out networks', () => {
  expect(networkOf('192.0.2.71/24')).toBe('192.0.2.0/24');
  expect(networkOf('198.51.100.200/25')).toBe('198.51.100.128/25');
  expect(networkOf('fd00::5/64')).toBe('fd00::5/64');
});
it('compares and reads versions', () => {
  expect([atLeast('9.3.1', 9, 3), atLeast('9.2.41', 9, 3), atLeast('10.0', 9, 3)]).toEqual([true, false, true]);
  expect(shortVer({ version: { str: '20.2.5' } })).toBe('20.2.5');
  expect(shortVer('ceph version 20.2.5 (abc) tentacle (stable)')).toBe('20.2.5');
  expect(shortVer(undefined)).toBe('');
});
