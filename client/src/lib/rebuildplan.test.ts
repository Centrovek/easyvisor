import { describe, expect, it } from 'vitest';
import { cephRoom, choices, disksNeeded, healthOf, isDone, lasted, leftOver, mindKept, nextStep, pickDisks, planMarks, screenOf, sightOf, sightWithout, spread, statusOf, stepMarks, stepsOf, type Choice, type Extra, type Plan } from './rebuildplan';
import type { Facts, Run, Saved } from './rebuildrules';

const saved: Saved = {
  node: 'n3', at: 2010, pve: '9.3', ip: '10.0.0.3', links: {}, extra: [], left: [], files: { names: ['/etc/hosts'] }, packages: 3, users: [], kernel: [], pools: [],
  disks: [{ name: 'sda', size: 32e9, system: 1, holds: [] }, { name: 'sdb', size: 32e9, system: 0, holds: ['osd.3'] }], ceph: { osds: [3], services: [['mon', 'n3'], ['mgr', 'n3']] }, guests: [], lost: [],
};
const three = (on3 = true) => ['n1', 'n2', 'n3'].map((name) => ({ name, online: name !== 'n3' || on3 }));
const room = (sizes = [32e9, 32e9, 32e9], up3 = true) => ({ copies: 3, per: 6e9, byHost: true, hosts: sizes.map((size, i) => ({ name: `n${i + 1}`, size, up: i !== 2 || up3 })) });
const C = (x: object = {}) => ({ ok: true, short: 0, moving: 0, host: true, no: 'only 2', held: [], full: false, installed: true, lost: 0, room: room(), ...x });
const mon = (host: string, up = true) => ({ kind: 'mon' as const, name: host, host, up, active: up, role: '', ver: '', addr: '' });
const cephAll = { mons: ['n1', 'n2', 'n3'].map((host) => ({ host, up: true })), osds: ['n1', 'n2', 'n3'].map((host) => ({ host, up: true })) };
const V = { pve: '9.3.1', ceph: '19.2.3', waiting: 0 };
const facts = (x: Partial<Facts> = {}): Facts => ({ node: 'n3', mode: 'rebuild', here: 'n1', members: three(), quorate: true, guests: [], ha: ['vm:100'], haMoves: [], rules: [], repl: [], stores: [], jobs: [], svcs: [], osds: [], unread: [], vers: { n1: V, n2: V, n3: V }, agent: true, now: 5000, ceph: C(), cephAll, ...x });
const run = (plan: Plan, done: Run['done'] = {}, more: Partial<Run> = {}): Run => ({ node: 'n3', started: 1900, links: {}, guests: [{ vmid: 100, type: 'qemu', name: 'web' }], done, plan, ...more });
const osd = { id: 3, up: true, isIn: true }, web = { vmid: 100, type: 'qemu', name: 'web', status: 'running' };
const extra = (x: Partial<Extra> = {}): Extra => ({ agents: { n1: '1', n2: '1' }, want: '1', check: { only: 0, pause: 0 }, room: [], mgrOff: [], ...x });
const full = (x: Partial<Facts> = {}) => facts({ saved, guests: [web], osds: [osd], svcs: [mon('n3')], ...x });

describe('the steps go in order', () => {
  const p: Plan = { on: 1, go: 2000 };
  it('while taking it out', () => {
    expect(nextStep(full({ run: run({}) }), {})).toBeNull();
    expect(stepsOf(full({ run: run(p) }), p, 'take')).toEqual(['save', 'guests', 'osds', 'services', 'health', 'out']);
    expect(nextStep(full({ run: run(p), saved: { ...saved, at: 1000 } }), p)).toBe('save');
    expect(nextStep(full({ run: run(p) }), p)).toBe('guests');
    expect(nextStep(full({ run: run(p), guests: [] }), p)).toBe('osds');
    expect(nextStep(full({ run: run(p), guests: [], osds: [] }), p)).toBe('services');
    const empty = { run: run(p), guests: [], osds: [], svcs: [] };
    expect(nextStep(full(empty), p)).toBe('health');
    expect(nextStep(full(empty), { ...p, did: { health: 1 } })).toBe('out');
    expect(nextStep(full(empty), { ...p, ha: 1, did: { health: 1 } })).toBe('ha');
  });
  it('big folders belong to saving, and count only when saved this time', () => {
    const b: Plan = { ...p, big: [{ path: '/opt/x', store: 'nas' }] }, at = (big: number) => ({ ...saved, big: [{ path: '/opt/x', store: 'nas', file: 'f', at: big }] });
    expect(isDone(full({ saved }), b, 'save')).toBe(false); expect(isDone(full({ saved: at(10) }), b, 'save')).toBe(false); expect(isDone(full({ saved: at(2100) }), b, 'save')).toBe(true);
  });
  const gone = { members: three(false).slice(0, 2), osds: [], svcs: [], guests: [] };
  it('then wait for the installation, and for the password', () => {
    expect(nextStep(full({ ...gone, run: run(p, { removed: 3000 }) }), p)).toBeNull();
    const v: Plan = { ...p, vote: { address: 'pi', key: 'k' } };
    expect(nextStep(full({ ...gone, run: run(v, { removed: 3000 }) }), v)).toBe('vote');
    expect(nextStep(full({ ...gone, run: run(v, { removed: 3000 }) }), { ...v, vote: { ...v.vote!, set: 1 }, installed: 1 })).toBe('unvote');
    expect(nextStep(full({ ...gone, run: run(p, { removed: 3000 }) }), { ...p, installed: 1 })).toBe('join');
  });
  const joined = { removed: 3000, joined: 4000 }, q: Plan = { ...p, installed: 1 };
  it('and go on once it is back', () => {
    const at = (done: object, x: Partial<Facts> = {}, plan: Plan = q, more: Partial<Run> = {}) => nextStep(full({ guests: [], osds: [], svcs: [], run: run(plan, { ...joined, ...done }, more), ...x }), plan);
    expect(at({})).toBe('update');
    expect(at({ update: 4100 }, { uptime: 9000 }, q, { update: { at: 4100, restart: 1 } })).toBe('update');
    expect(at({ update: 4100 }, { uptime: 100 }, q, { update: { at: 4100, restart: 1 } })).toBe('settings');
    expect(at({ noupdate: 4100 })).toBe('settings');
    expect(at({ update: 4100, settings: 4200 })).toBe('disk');
    expect(at({ update: 4100, settings: 4200, osds: 4300 })).toBe('back');
    expect(at({ update: 4100, settings: 4200 }, { osds: [osd] })).toBe('back');
    expect(at({ update: 4100, settings: 4200 }, { osds: [osd] }, { ...q, did: { back: 1 } })).toBeNull();
    expect(at({ update: 4100, settings: 4200 }, { osds: [osd] }, { ...q, ha: 1, did: { ha: 1 }, disks: [{ vmid: 1, type: 'qemu', disk: 'scsi0', from: 'ceph', to: 'nas', name: 'a', at: 'to' }] })).toBe('arm');
  });
  it('and each has its page', () => {
    const s = (plan: Plan, done: object = {}, x: Partial<Facts> = {}) => screenOf(full({ run: run(plan, done), ...x }));
    expect(screenOf(full())).toBe('begin'); expect(s({})).toBe('begin'); expect(s(p)).toBe('taking');
    expect(s({}, {}, { members: three(false) })).toBe('hand');
    expect(s(p, { removed: 1 }, gone)).toBe('install'); expect(s({ ...q, on: 0 }, { removed: 1 }, gone)).toBe('join'); expect(s(q, { removed: 1 }, gone)).toBe('bringing');
    expect(s(q, joined, { guests: [], osds: [], svcs: [] })).toBe('bringing');
    expect(s({ ...q, on: 0, stop: { step: 'disk', why: '', ask: 'disk' } }, joined)).toBe('question');
    expect(s({ ...q, on: 0, stop: { step: 'update', why: '', ask: 'update' } }, joined)).toBe('updates');
    expect(s({ ...q, on: 0, did: { back: 1 } }, { ...joined, update: 1, settings: 2 })).toBe('done');
  });
  it('and say what they do', () => {
    const f = full({ run: run({ ...p, took: { save: 12 } }) }), m = stepMarks(f, f.run!.plan!, 'take', 'web: 40%');
    expect(m[0]).toMatchObject({ k: 'ok', text: 'Saved its settings', right: '12 seconds' });
    expect(m[1]).toMatchObject({ k: 'run', text: 'Moving guests off of n3', note: 'web: 40%' });
    expect(m[2]).toMatchObject({ k: 'wait', text: 'Remove osd.3 and wipe its disk', note: expect.stringContaining('a copy less') });
    expect(m[3].text).toBe('Remove its Ceph monitor and manager');
    expect(stepMarks(f, { ...p, on: 0, stop: { step: 'guests', why: 'no' } }, 'take')[1]).toMatchObject({ k: 'bad', note: 'no' });
    expect(planMarks(full())[0].text).toContain('latest versions'); expect(planMarks(full()).map((x) => x.text)).not.toContain("Check the cluster's health again");
    expect(planMarks(full()).at(-1)!.text).toBe('Check the health again, shut it down and take it out of the cluster');
    expect(JSON.stringify(planMarks(full({ ceph: C({ no: '' }) })))).toContain('This can take hours');
  });
  it('a node without Ceph has no steps for it', () => expect(stepsOf(facts({ ceph: undefined, run: run(p), saved: { ...saved, ceph: null } }), p, 'take')).toEqual(['save', 'guests', 'health', 'out']));
  it('time in words', () => expect([12, 60, 600, 7200].map(lasted)).toEqual(['12 seconds', '1 minute', '10 minutes', '2 hours']));
});

describe('cluster status', () => {
  const st = (x: Partial<Facts>) => statusOf(sightOf(full(x)));
  it('green when a node can fail', () => expect(st({})).toMatchObject({ word: 'Green', marks: [{ text: '3 of 3 nodes on' }, { text: 'Ceph has 3 of 3 copies' }, { text: 'HA is ready' }] }));
  it('yellow while it is out', () => {
    const s = st({ members: three().slice(0, 2), run: run({}, { removed: 1 }), osds: [], ceph: C({ short: 9, room: room([32e9, 32e9]) }) });
    expect(s).toMatchObject({ word: 'Yellow', marks: [{ k: 'warn', text: '2 of 3 nodes on', note: 'n3 is out for its rebuild' }, { text: 'Ceph has 2 of 3 copies' }, { text: 'HA has no node to spare' }] });
    expect(s.text).toContain('data can be lost');
    expect(statusOf(sightWithout(full(), {}))).toMatchObject({ word: 'Yellow', marks: s.marks });
  });
  it('red when one more goes', () => {
    const s = st({ members: [{ name: 'n1', online: true }, { name: 'n2', online: false }], quorate: false, run: run({}, { removed: 1 }), osds: [], ceph: C({ ok: false }) });
    expect(s).toMatchObject({ word: 'Red', head: 'Ceph and HA have stopped', text: expect.stringContaining('Turn n2 on again') });
  });
  it('not red while Ceph only sorts itself out', () => {
    const s = st({ ceph: C({ lost: 1, brief: true }) });
    expect(s).toMatchObject({ word: 'Yellow' }); expect(s.marks[1].text).toBe('Ceph is sorting its data');
  });
  it('red when Ceph alone stands still', () => expect(st({ ceph: C({ lost: 3, short: 3 }) })).toMatchObject({ word: 'Red', head: 'Ceph has stopped' }));
  it('never green while a node is in maintenance', () => {
    const r = statusOf(sightOf(full({ maint: ['n2'] })));
    expect(r).toMatchObject({ word: 'Yellow', marks: [{ k: 'warn', text: '3 of 3 nodes on', note: 'n2 is in maintenance mode' }, { k: 'ok' }, { k: 'warn', text: 'HA has no node to spare' }] });
  });
  it("isn't known when a part is missing or the answer is old", () => {
    const part = statusOf(sightOf(full({ unread: ["Ceph's pools"], cephMute: true, ceph: C({ room: { ...room(), copies: 1 } }) })));
    expect(part).toMatchObject({ tone: 'none', word: 'Not known' }); expect(JSON.stringify(part)).not.toContain('of 1 copies');
    const old = statusOf(sightOf(full(), false));
    expect(old).toMatchObject({ tone: 'none', word: 'Not known' }); expect(old.marks.every((m) => m.k === 'wait')).toBe(true);
    expect(JSON.stringify(statusOf(sightOf(full({ unread: ["Ceph's pools"], ceph: C({ room: { ...room(), copies: 1 } }) }), false)))).not.toContain('of 1 copies');
    expect(statusOf(sightWithout(full(), {}, false)).tone).toBe('none');
    expect(statusOf(sightOf(full({ unread: ['the HA rules'], quorate: false }))).word).toBe('Red');
  });
  it('red when the node has the only copy of something', () => {
    const s = statusOf(sightWithout(full(), {}, true, 4));
    expect(s).toMatchObject({ word: 'Red', head: 'Data would be lost' }); expect(s.marks[1]).toMatchObject({ k: 'bad' });
  });
  it('a vote from outside spares a node', () => expect(statusOf(sightWithout(full(), { vote: { address: 'a', key: '' } })).marks[2].text).toBe('HA is ready'));
  it('works without Ceph and HA', () => expect(st({ ceph: undefined, ha: [] })).toMatchObject({ word: 'Green', marks: [{ k: 'ok' }] }));
});

describe('may it go', () => {
  const h = (x: Partial<Facts> = {}, e: Partial<Extra> = {}, p: Plan = {}, again = false) => healthOf(full(x), p, extra(e), again), texts = (r: ReturnType<typeof h>, k: string) => r.marks.filter((m) => m.k === k).map((m) => m.text);
  it('yes, but no node is to spare', () => { const r = h(); expect(r.red).toEqual([]); expect(texts(r, 'warn')).toEqual(['No node is to spare while n3 is away']); expect(r.marks.at(-1)!.note).toBe('If n1 or n2 goes off then, Ceph and HA stop'); });
  it('a vote from outside helps', () => expect(texts(h({}, {}, { vote: { address: 'a', key: '' } }), 'warn')).toEqual([]));
  it('old versions are said, and don\'t forbid it', () => { const r = h({ vers: { n1: V, n2: { ...V, waiting: 3 }, n3: V } }); expect(r.old).toEqual(['Updates are waiting: n2 (3)']); expect(r.red).toEqual([]); });
  it('no, when something is wrong already', () => {
    expect(h({ members: [{ name: 'n1', online: true }, { name: 'n2', online: false }, { name: 'n3', online: true }] }).red).toEqual(['n2 is off']);
    expect(h({ ceph: C({ short: 2 }) }).red).toEqual(['Ceph has fewer copies than it should']);
    expect(h({ ceph: C({ lost: 2, short: 2, brief: true }) }).red).toEqual(['Ceph is sorting its data']);
    expect(h({ ceph: C({ lost: 2, short: 2 }) }).red).toEqual(["Some of Ceph's data can't be used now"]);
    expect(h({}, { check: { only: 2, pause: 0 } }).red).toEqual(['Data would be lost without n3']);
    expect(h({}, { check: null }).red).toHaveLength(1);
    expect(h({ here: 'n3' }).red[0]).toContain('comes from n3');
    expect(h({ unread: ['the HA rules'] }).red).toHaveLength(1);
    expect(h({ maint: ['n1'] }).red).toEqual(['n1 is in maintenance mode']); expect(h({ maint: ['n1'], osds: [], svcs: [] }, {}, {}, true).red[0]).toContain('n1 is in maintenance mode');
    expect(h({ cephAll: { ...cephAll, mons: [{ host: 'n1', up: true }, { host: 'n3', up: true }, { host: 'n2', up: false }] } }).red).toEqual(['Too few Ceph monitors would be left']);
  });
  it('names a manager that is off, and guests without room', () => expect(texts(h({}, { mgrOff: ['n1'], room: ['web'] }), 'warn').slice(0, 2)).toEqual(['The Ceph manager on n1 is off', 'The other nodes have no room for web']));
  it('once its disks are out, a copy less is expected', () => {
    const r = h({ osds: [], svcs: [], ceph: C({ short: 9 }), cephAll: { mons: cephAll.mons.slice(0, 2), osds: cephAll.osds.slice(0, 2) } }, {}, {}, true);
    expect(r.red).toEqual([]);
    expect(h({ osds: [], ceph: C({ lost: 1, short: 9 }) }, {}, {}, true).red[0]).toContain("can't be used");
  });
});

describe('where guests go', () => {
  it('the biggest first, to the most room', () => expect(spread([{ vmid: 1, mem: 2 }, { vmid: 2, mem: 8 }, { vmid: 3, mem: 6 }], [{ node: 'a', free: 10 }, { node: 'b', free: 9 }])).toEqual({ 2: 'a', 3: 'b', 1: 'b' }));
  it('or nowhere', () => { expect(spread([{ vmid: 1, mem: 20 }], [{ node: 'a', free: 10 }])).toEqual({ 1: '' }); expect(spread([{ vmid: 1, mem: 2, not: ['a'] }], [{ node: 'a', free: 10 }])).toEqual({ 1: '' }); });
});

describe('disks needed', () => {
  const away = (x: object = {}, s = saved) => full({ saved: s, osds: [], svcs: [], guests: [], members: three().slice(0, 2), run: run({}, { removed: 1 }, { ceph: { osds: [3], services: [] } }), ceph: C({ short: 9, room: room([32e9, 32e9]), ...x }) });
  it('as in the draft', () => expect(disksNeeded(away(), 'evtest')).toEqual({ note: true, list: [
    { key: 'sda', label: 'System disk, was sda, 32 GB', size: 'Min 16 GB' },
    { key: 'sdb', label: 'Ceph (evtest), was sdb, 32 GB', size: '10 to 32 GB', ref: true, must: true, need: 'Cluster needs 1 more drive' }] }));
  it('optional when Ceph has enough nodes', () => expect(disksNeeded(away({ room: room([32e9, 32e9, 32e9].concat(32e9)) }), 'e').list[1]).toMatchObject({ size: expect.stringMatching(/^Up to/), must: false, need: 'Optional, for additional storage' }));
  it('several, each with its share', () => {
    const s = { ...saved, disks: [...saved.disks, { name: 'sdc', size: 32e9, system: 0, holds: ['osd.4'] }], ceph: { osds: [3, 4], services: [] } };
    const l = disksNeeded(full({ ...away({ room: { ...room([64e9, 64e9]), per: 40e9 } }, s), run: run({}, { removed: 1 }, { ceph: { osds: [3, 4], services: [] } }) }), '').list;
    expect(l).toHaveLength(3); expect(l[2]).toMatchObject({ label: 'Ceph, was sdc, 32 GB', need: 'Cluster needs 2 more drives' }); expect(l[1].size).toMatch(/to 32 GB$/);
  });
  it('without a smallest size when it would be as big as the largest', () => expect(disksNeeded(away({ room: { ...room([32e9, 32e9]), per: 27e9 } }), '').list[1].size).toBe('Up to 32 GB'));
  it('nothing for a node without Ceph, and a warning for disks to keep', () => {
    expect(disksNeeded(facts({ saved: { ...saved, ceph: null, disks: [saved.disks[0], { name: 'sdb', system: 0, holds: ['pool tank'] }] } }), '').list).toMatchObject([{ key: 'sda' }, { keep: true, size: 'pool tank' }]);
    expect(disksNeeded(full({ run: run({}, { short: 1, removed: 1 }), osds: [{ ...osd, up: false }] }), '').list[1]).toMatchObject({ keep: true });
  });
  it('the most that has copies elsewhere', () => {
    const at = (l: number[]) => Math.round(cephRoom(full({ ceph: C({ room: { copies: 3, per: 1, byHost: true, hosts: l.map((size, i) => ({ name: `x${i}`, size, up: true })) } }) }))!.max);
    expect(at([32, 32])).toBe(32); expect(at([32, 100])).toBe(32); expect(at([30, 30, 30])).toBe(45); expect(at([10, 10, 100])).toBe(20);
  });
});

describe('which disk is for Ceph', () => {
  const D = (n: string, x: object = {}) => ({ devpath: `/dev/${n}`, size: 32e9, model: 'QEMU', parts: [], ...x }) as any, S = { vgs: [{ name: 'ceph-1', size: 1, free: 0, on: ['/dev/sdb'] }, { name: 'pve', size: 1, free: 0, on: ['/dev/sda3'] }], thin: [], pools: [], dirs: [] };
  const sys = D('sda', { parts: [{ devpath: '/dev/sda3', used: 'LVM' }] }), old = D('sdb', { used: 'LVM', osdid: 3 });
  it('never the system disk, and an old one of Ceph only after asking', () => {
    const l = choices([sys, old], S, []);
    expect(l[0].no).toContain('pve'); expect(l[1]).toMatchObject({ vg: 'ceph-1', holds: 'Holds an old Ceph disk, osd.3. Nothing uses it now.' });
    expect(pickDisks(l, 1, [{ name: 'sdb' }])).toBeNull();
    expect(pickDisks(l, 1, [], { dev: '/dev/sdb' })).toBeNull(); expect(pickDisks(l, 1, [], { dev: '/dev/sdb', erase: 1 })).toMatchObject([{ name: 'sdb' }]); expect(pickDisks(l, 1, [], { dev: '/dev/sda', erase: 1 })).toBeNull();
  });
  it('not one that runs already', () => expect(choices([old], S, [3])[0].no).toContain('osd.3'));
  it('an empty one by itself, if it is clear which', () => {
    const l = choices([sys, D('sdb'), D('sdc', { size: 8e12 })], { ...S, vgs: [S.vgs[1]] }, []);
    expect(pickDisks(l, 1, [{ name: 'sdb', size: 32e9 }])).toMatchObject([{ name: 'sdb' }]);
    expect(pickDisks(l, 1, [{ name: 'sdx' }])).toBeNull(); expect(pickDisks(l, 2, [])).toHaveLength(2); expect(pickDisks(l, 0, [])).toEqual([]);
  });
});

it('says what is left', () => expect(leftOver(full({ guests: [{ ...web, status: 'stopped' }], vers: { n1: V, n3: { ...V, pve: '9.2.0' } } }), { stay: [100] })).toHaveLength(2));

it('never proposes a disk that held something else', () => {
  const c = (dev: string, holds = ''): Choice => ({ dev: '/dev/' + dev, name: dev, size: 1e12, model: '', holds });
  const was = [{ name: 'sdb', size: 1e12, serial: 'S1', holds: ['storage tank'] }, { name: 'sdc', size: 1e12, serial: 'S2', holds: ['osd.1'] }];
  // the names changed places with the new installation; the serial numbers didn't
  const l = mindKept([c('sdb'), c('sdc')], [{ devpath: '/dev/sdb', serial: 'S2' }, { devpath: '/dev/sdc', serial: 'S1' }] as never, was);
  expect(l.map((x) => !!x.kept)).toEqual([false, true]);
  expect(l[1].holds).toContain('storage tank');
  expect(pickDisks(l, 1, was)?.map((x) => x.name)).toEqual(['sdb']);
  expect(mindKept([c('sdb')], [{ devpath: '/dev/sdb' }] as never, was)[0].kept).toBe(true);
});
it('says when the web server would be lost', () => {
  const x = { agents: { n2: '1', n3: '1' }, want: '1', check: null, room: [], mgrOff: [], web: true };
  const says = (big: { path: string; store: string }[]) => healthOf(full(), { big }, x).marks.some((m) => m.k === 'warn' && m.text.includes('web server'));
  expect(says([])).toBe(true); expect(says([{ path: '/opt/easyvisor', store: 'nas' }])).toBe(false);
});
