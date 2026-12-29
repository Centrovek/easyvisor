import { describe, expect, it } from 'vitest';
import { AGENT_SOURCE } from './agentproto';
import { GROUPS, addressBad, guestFate, mentions, missingDisks, noneToSpare, olderThan, pathsBad, stillToUpdate, quorumAfter, rebuildSteps, removeBlock, removeDialog, savedGroups, toBringBack, upToDate, without, type Do, type Facts, type Saved, restartFacts, restartUnderWay, problemsLeft, monitorOut } from './rebuildrules';

const saved: Saved = {
  node: 'n3', at: 2010, pve: '9.3', ip: '10.0.0.3', links: { link0: '10.0.0.3' }, extra: [], left: [], files: { names: ['/etc/hosts'], network: ['/etc/network/interfaces'] }, packages: 3, users: ['vm'], kernel: [], pools: [{ name: 'tank' }],
  disks: [{ name: 'sda', size: 32e9, system: 1, holds: [] }, { name: 'sdb', size: 8e12, system: 0, holds: ['pool tank'] }], ceph: null, guests: [{ vmid: 100, type: 'qemu', lost: ['local-lvm'] }, { vmid: 101, type: 'lxc', lost: [] }], lost: ['local-lvm'],
};
const facts = (x: Partial<Facts> = {}): Facts => ({ node: 'n3', mode: 'rebuild', here: 'n1', members: ['n1', 'n2', 'n3'].map((name) => ({ name, online: name !== 'n3' })), quorate: true, guests: [], ha: [], haMoves: [], rules: [], repl: [], stores: [], jobs: [], svcs: [], osds: [], unread: [], vers: {}, agent: true, now: 5000, ...x });
const on = ['n1', 'n2', 'n3'].map((name) => ({ name, online: true })), gone = ['n1', 'n2'].map((name) => ({ name, online: true }));
const run = { node: 'n3', started: 2000, links: {}, guests: [{ vmid: 100, type: 'qemu' }], done: {} };
const acts = new Proxy({}, { get: () => () => {} }) as Do;
const steps = (f: Facts, back = 0, no = '') => rebuildSteps(f, acts, { no, back, date: String });
const states = (f: Facts, back = 0) => Object.fromEntries(steps(f, back).map((s) => [s.key, s.state]));
const osd = (x: object = {}) => ({ id: 1, up: true, isIn: true, ...x }), C = (x: object = {}) => ({ ok: true, short: 0, moving: 0, host: true, no: '', held: [], full: false, installed: true, ...x });
const labels = (f: Facts, key: string) => (steps(f).find((s) => s.key === key)?.buttons ?? []).map((b) => (b ? b.label : ''));
const g = (vmid: number, type = 'qemu') => ({ vmid, type });

describe('removing a node', () => {
  it('is refused while it is on, unread, without quorum, or for the node of this page', () => {
    expect(removeBlock(facts())).toBe('');
    expect(removeBlock(facts({ members: on }))).toContain('still on');
    expect(removeBlock(facts({ here: 'n3' }))).toContain('comes from');
    expect(removeBlock(facts({ quorate: false }))).toContain('Too few');
    expect(removeBlock(facts({ quorate: false, members: [{ name: 'n1', online: true }, { name: 'n3', online: false }] }))).toContain('pvecm expected 1');
    expect(removeBlock(facts({ unread: ['the HA rules'] }))).toContain('the HA rules');
    expect(removeBlock(facts({ members: [{ name: 'n3', online: false }], here: undefined }))).toContain('no other node');
  });
  it('for good says which guests go with it', () => expect(removeDialog(facts({ mode: 'remove', guests: [g(100)] })).facts![0]).toMatchObject({ k: 'b', t: expect.stringContaining('100') }));
  it('says what is lost, and asks for the name', () => {
    const d = removeDialog(facts({ saved, guests: [g(100), g(101, 'lxc'), g(102)] }));
    expect(d.level).toBe('typed');
    const t = d.facts!.map((x) => x.t);
    expect(t[0]).toMatch(/erases: 100$/); expect(t[1]).toMatch(/isn't known.*102$/); expect(t[2]).toMatch(/stay off.*101$/);
    expect(t.some((x) => x.includes('no other node may go off (n1, n2)'))).toBe(true);
    expect(removeDialog(facts({ members: on })).level).toBe('block');
  });
  it('counts what quorum needs', () => expect(quorumAfter(facts({ members: [...on, { name: 'n4', online: true }, { name: 'n5', online: false }] }))).toEqual({ left: 4, online: 3, need: 3 }));
});

describe('what names the node', () => {
  const f = facts({ rules: [{ rule: 'a', nodes: 'n1:2,n3:1' }, { rule: 'b', nodes: 'n3' }, { rule: 'c', nodes: 'n33,n1' }], stores: [{ storage: 's', nodes: 'n3,n2' }, { storage: 'all' }], repl: [{ id: '100-0', target: 'n3' }, { id: '100-1', target: 'n1' }], jobs: [{ id: 'j', node: 'n3' }] });
  it('is cleaned up unless nothing would be left', () => {
    const m = mentions(f);
    expect(m.rules.map((r) => r.rule)).toEqual(['a']); expect(m.stores.map((s) => s.storage)).toEqual(['s']); expect(m.repl.map((r) => r.id)).toEqual(['100-0']);
    expect(m.byHand).toHaveLength(2);
  });
  it('keeps the others with their priority', () => { expect(without('n1:2,n3:1', 'n3')).toBe('n1:2'); expect(without('n33,n3', 'n3')).toBe('n33'); });
});

describe('the steps of a rebuild', () => {
  it('go from saving to finishing', () => {
    expect(states(facts({ members: on, run }))).toMatchObject({ save: 'now', empty: 'wait', off: 'wait', out: 'wait', install: 'wait', join: 'wait', put: 'wait', back: 'wait' });
    expect(states(facts({ members: on, run, saved, guests: [g(100)] }))).toMatchObject({ save: 'done', empty: 'now', off: 'wait' });
    expect(states(facts({ members: on, run, saved, guests: [g(101, 'lxc')] }))).toMatchObject({ empty: 'done', off: 'now', out: 'wait' });
    expect(states(facts({ run, saved }))).toMatchObject({ empty: 'done', off: 'done', out: 'now', install: 'wait' });
    expect(states(facts({ members: gone, run: { ...run, done: { removed: 3000 } }, saved }))).toMatchObject({ out: 'done', install: 'now', join: 'now', put: 'wait' });
    const joined = { ...run, done: { removed: 3000, joined: 4000, update: 4100 } };
    expect(states(facts({ members: on, run: joined, saved }), 1)).toMatchObject({ join: 'done', put: 'now', back: 'wait' });
    expect(states(facts({ members: on, run: { ...joined, done: { ...joined.done, settings: 4500 } }, saved }), 1)).toMatchObject({ put: 'done', back: 'now' });
    expect(states(facts({ members: on, run: { ...joined, done: { ...joined.done, settings: 4500 }, problems: ['x'] }, saved }))).toMatchObject({ put: 'bad', back: 'done' });
  });
  it('work for a node that died with nothing saved', () => {
    expect(states(facts({ run }))).toMatchObject({ save: 'skip', empty: 'done', out: 'now' });
    expect(states(facts({ members: on, run: { ...run, done: { removed: 1, joined: 2 } } }))).toMatchObject({ save: 'skip', update: 'now', put: 'skip', back: 'wait' });
    expect(states(facts({ members: on, run: { ...run, done: { removed: 1, joined: 2, noupdate: 3 } } }))).toMatchObject({ update: 'skip', put: 'skip', back: 'done' });
  });
  it('do not take an older save for this one', () => {
    const old = { ...saved, at: 1000 }, step = (x: Partial<Facts>) => steps(facts({ run, saved: old, ...x })).find((s) => s.key === 'save');
    expect(step({ members: on })).toMatchObject({ state: 'now', text: expect.stringContaining('before this rebuild began') });
    expect(states(facts({ members: on, run, saved: old }))).toMatchObject({ save: 'now', empty: 'wait', off: 'wait' });
    expect(step({})).toMatchObject({ state: 'done', text: expect.stringContaining("aren't in it") });
    expect(step({ members: on, saved: { ...saved, at: 1950 } })).toMatchObject({ state: 'done' });
    expect(JSON.stringify(removeDialog(facts({ run, saved: old })).facts)).toContain('Later changes are lost');
  });
  it('say which guests HA brings elsewhere', () => {
    const f = facts({ members: on, run, saved, guests: [g(101, 'lxc')], ha: ['ct:101'], haMoves: ['ct:101'] }), t = JSON.stringify(steps(f).find((x) => x.key === 'empty')!.lines);
    expect(t).toContain('HA brings these'); expect(t).not.toContain('off until it is back'); expect(states(f)).toMatchObject({ empty: 'done' });
    expect(JSON.stringify(steps({ ...f, haMoves: [] }).find((x) => x.key === 'empty')!.lines)).toContain('off until it is back');
    expect(JSON.stringify(removeDialog({ ...f, members: facts().members }).facts)).toContain("HA hasn't started these");
  });
  it('do not call a node empty when something could not be read', () => expect(states(facts({ run, saved, unread: ['the list of guests'] })).empty).toBe('now'));
  it('do not take an unread list of OSDs for a node without any', () => {
    const off = (unread: string[]) => steps(facts({ members: on, run, saved, unread, cephMute: !!unread.length, ceph: C() })).find((x) => x.key === 'off')!.buttons![0];
    expect(off(["Ceph's OSDs"])).toMatchObject({ no: expect.stringContaining("doesn't answer completely") }); expect(off([])).toMatchObject({ no: '' });
  });
  it('warn about the disks to keep when installing', () => {
    const s = steps(facts({ members: gone, run: { ...run, done: { removed: 3000 } }, saved })).find((x) => x.key === 'install')!;
    const t = JSON.stringify(s.lines); expect(t).toContain("Don't pick sdb"); expect(t).toContain('Install on sda'); expect(t).toContain('10.0.0.3');
  });
  const V = (pve = '9.3.1', ceph = '20.2.5', waiting: number | null = 0) => ({ pve, ceph, waiting });
  it('begin with whether the other nodes are up to date', () => {
    const at = (vers: Facts['vers']) => { const f = facts({ members: on, saved, run, vers }); return [states(f).current, upToDate(f)]; };
    expect(steps(facts({ members: on, run }))[0].key).toBe('current');
    expect(at({ n1: V(), n2: V(), n3: V('9.2.2', '20.2.5', 80) })).toEqual(['done', []]);
    expect(at({ n1: V(), n2: V('9.10.0', '20.2.4', 3) })).toEqual(['now', ['Proxmox VE differs: n1 9.3.1, n2 9.10.0', 'Ceph differs: n1 20.2.5, n2 20.2.4', 'Updates are waiting: n2 (3)']]);
    expect(at({ n1: V(), n2: V('9.3.1', '', null) })).toEqual(['now', ["Couldn't read the versions or updates of n2"]]);
  });
  it('update it right after it joined, before anything comes back', () => {
    const done = { removed: 1, joined: 2 }, vers = { n1: V(), n2: V(), n3: V('9.2.2', '') };
    const at = (r: object, x: Partial<Facts> = {}) => facts({ members: on, saved, vers, run: { ...run, done, ...r }, ...x }), main = (f: Facts, k: string) => (steps(f).find((s) => s.key === k)!.buttons ?? []).filter((b) => b && b.look === 'main').map((b) => b && b.label);
    expect(olderThan(at({}))).toEqual({ mine: 'Proxmox VE 9.2.2', others: 'Proxmox VE 9.3.1' });
    const keys = steps(at({})).map((s) => s.key); expect(keys.slice(keys.indexOf('join'), keys.indexOf('join') + 3)).toEqual(['join', 'update', 'put']);
    expect(states(at({}))).toMatchObject({ update: 'now', put: 'wait' }); expect([main(at({}), 'update'), main(at({}), 'put')]).toEqual([['It is updated…'], []]);
    expect(states(at({ update: { at: 3, problem: 'x' } }))).toMatchObject({ update: 'now', put: 'wait' });
    const upd = { done: { ...done, update: 4000 }, update: { at: 4000, restart: 1 } }, now = { vers: { n1: V(), n2: V(), n3: V('9.3.1', '') } };
    expect(states(at(upd, { ...now, uptime: 4000 }))).toMatchObject({ update: 'now', put: 'wait' }); expect(main(at(upd, { ...now, uptime: 4000 }), 'update')).toEqual(['Restart…']);
    expect(states(at(upd, { ...now, uptime: 100 }))).toMatchObject({ update: 'done', put: 'now' });
    expect(states(at({ done: { ...done, noupdate: 5 } }))).toMatchObject({ update: 'now', put: 'now' });
    expect(states(at({ clean: 1, ceph: { osds: [], services: [['mon', 'n3']] } }, { ceph: C() }))).toMatchObject({ update: 'now', ceph: 'wait' });
  });
  it('say what is missing after updating by hand', () => {
    const r = { waiting: 0, half: 0, restart: 1 }, old = { mine: 'Ceph 19.2.3', others: 'Ceph 20.2.0' };
    expect(stillToUpdate('n3', r, null)).toBe('');
    expect(stillToUpdate('n3', { ...r, waiting: 1 }, old)).toBe('1 update is waiting on n3.');
    expect(stillToUpdate('n3', { ...r, waiting: 24, half: 1 }, null)).toContain('dpkg --configure -a');
    expect(stillToUpdate('n3', r, old)).toBe('Nothing is waiting, but n3 has Ceph 19.2.3 and the others have Ceph 20.2.0. Check its repositories.');
  });
  it('name the OSDs whose disk is not in the node', () => {
    expect(missingDisks('n3', [2, 5], [5, 7])).toContain('has osd.2.'); expect(missingDisks('n3', [2], [2])).toBe('');
  });
  it('claim nothing about what was saved while no agent runs', () => {
    for (const members of [on, facts().members, gone]) {
      const s = steps(facts({ members, agent: false }));
      expect(s.map((x) => x.key)).toEqual(['unknown']); expect(JSON.stringify(s)).not.toContain('Nothing was saved');
      expect(JSON.stringify(s).includes("Don't install anything yet")).toBe(members !== on);
    }
    expect(Object.keys(states(facts({ mode: 'remove', agent: false })))).toContain('out');
  });
  it('say when no other node can be spared', () => {
    const five = ['n1', 'n2', 'n3', 'n4', 'n5'].map((name) => ({ name, online: true }));
    expect(noneToSpare(facts({ members: on }))).toContain('(n1, n2)');
    expect(noneToSpare(facts({ members: on, qdevice: true }))).toBe(''); expect(noneToSpare(facts({ members: five }))).toBe('');
    expect(noneToSpare(facts({ members: five.map((m) => ({ ...m, online: m.name !== 'n5' })) }))).toContain('(n1, n2, n4)');
    expect(noneToSpare(facts({ members: five.map((m) => ({ ...m, online: m.name < 'n4' })) }))).toBe('');
  });
  it('show all that the installer asks for', () => {
    const at = (x: Partial<Saved>) => JSON.stringify(steps(facts({ members: gone, run: { ...run, done: { removed: 3000 } }, saved: { ...saved, ...x } })).find((s) => s.key === 'install')!.lines);
    const t = at({ install: { prefix: 24, gateway: '10.0.0.254', dns: '10.0.0.53', domain: 'lan' } });
    for (const x of ['n3.lan', '10.0.0.3/24', '10.0.0.254', '10.0.0.53']) expect(t).toContain(`"${x}"`);
    expect(at({})).toContain('"10.0.0.3"'); expect(at({})).not.toMatch(/undefined|Gateway/);
  });
  it('say so when a disk to keep looks like the system disk', () => {
    const at = (size: number, model: string, osds = [osd({ up: false })]) => JSON.stringify(steps(facts({ members: gone, osds, ceph: C(), run: { ...run, done: { removed: 3000 } }, saved: { ...saved, disks: [{ name: 'sda', size: 32e9, model: 'QEMU', serial: 'a', system: 1, holds: [] }, { name: 'sdb', size, model, serial: 'b', system: 0, holds: ['osd.1'] }] } })).find((s) => s.key === 'install')!.lines);
    expect(at(32e9, 'QEMU')).toContain('Detach the disks to keep'); expect(at(32e9, 'Other')).not.toContain('Detach'); expect(at(8e12, 'QEMU')).not.toContain('Detach');
    expect(at(32e9, 'QEMU', [])).not.toContain('Detach'); // empty, so there is nothing to keep
  });
  it('forget problems with OSDs that are settled since', () => {
    const left = (problems: string[], osds: Facts['osds'], x: Partial<Facts> = {}) => problemsLeft(facts({ members: on, ceph: { ok: true, short: 0, moving: 0, host: true, no: '', held: [], full: false, installed: true }, run: { ...run, problems }, osds, ...x }));
    const o = (id: number, up: boolean) => ({ id, up, isIn: up }), P = "Ceph: osd.2 isn't running";
    expect(left([P, 'Network: x'], [o(5, true)])).toEqual(['Network: x']); expect(left([P], [o(2, true)])).toEqual([]); expect(left([P], [o(2, false)])).toEqual([P]);
    expect(left([`${P}. mgr.n3 wasn't added`], [])).toEqual(["Ceph: mgr.n3 wasn't added"]);
    expect(left(["Ceph: osd.12 isn't running. No disk in this node has osd.1, osd.2. Ceph still waits for it"], [o(2, false)])).toEqual(['Ceph: No disk in this node has osd.1, osd.2. Ceph still waits for it']);
    expect(left([P], [], { unread: ["Ceph's OSDs"], cephMute: true })).toEqual([P]);
  });
  it('say when Ceph does not count its monitor', () => {
    const at = (svcs: Facts['svcs'], x: Partial<Facts> = {}) => facts({ members: on, saved: { ...saved, ceph: { osds: [], services: [['mon', 'n3']] } as never }, run: { ...run, done: { removed: 1, joined: 2, settings: 3 }, problems: ["Ceph: The monitor n3 runs, but Ceph doesn't count it"] }, ceph: C(), svcs, ...x });
    const mon = (active: boolean) => [{ kind: 'mon' as const, name: 'n3', host: 'n3', up: true, active, role: '', ver: '', addr: '' }];
    expect(monitorOut(at(mon(true)))).toBe(''); expect(problemsLeft(at(mon(true)))).toEqual([]); expect(states(at(mon(true)))).toMatchObject({ put: 'done' });
    expect(monitorOut(at(mon(false)))).toContain('less than it seems'); expect(states(at(mon(false)))).toMatchObject({ put: 'bad' }); expect(labels(at(mon(false)), 'put')).toContain('Let Ceph count it…'); expect(labels(at([]), 'put')).not.toContain('Let Ceph count it…'); expect(steps(at(mon(false))).at(-1)!.lines).toHaveLength(1);
    expect(monitorOut(at([]))).toContain('has none now'); expect(monitorOut(at([], { unread: ["Ceph's monitors"], cephMute: true }))).toBe(''); expect(monitorOut(at([], { ceph: undefined }))).toBe('');
  });
  it('offer no second restart while the first is under way', () => {
    const r = { ...run, done: { removed: 1, joined: 2, settings: 4000 }, after: ['restart' as const] }, put = steps(facts({ members: on, saved, run: r, uptime: 4000, restarting: true })).find((x) => x.key === 'put')!;
    expect(put.text).toBe('Restarting…'); expect(put.buttons!.some((b) => b && b.label === 'Restart…')).toBe(false); expect(put.buttons!.find((b) => b && b.label.startsWith('Put'))).toMatchObject({ no: 'n3 is restarting.' });
    expect([restartUnderWay(undefined, true, 50), restartUnderWay(5, true, 4000), restartUnderWay(60, false), restartUnderWay(90, true, 4000), restartUnderWay(90, true, 20), restartUnderWay(901, false)]).toEqual([false, true, true, true, false, false]);
  });
  it('say what a restart does to Ceph', () => {
    const t = (c: Partial<{ ok: boolean; short: number; moving: number }>, pause: number | null) => restartFacts('n3', { ok: true, short: 0, moving: 0, ...c }, pause).map((x) => x.k);
    expect(t({}, 0)).toEqual([]); expect(t({ moving: 3 }, 0)).toEqual(['w']); expect(t({ short: 2 }, 4)).toEqual(['w', 'b']); expect(t({ ok: false }, null)).toEqual(['b']); expect(t({ moving: 1 }, null)).toEqual(['w', 'w']); expect(t({}, null)).toEqual([]);
  });
  it('ask for a restart until it happened', () => {
    const r = { ...run, done: { removed: 1, joined: 2, settings: 4000 }, after: ['restart' as const] }, has = (uptime: number) => steps(facts({ members: on, saved, run: r, uptime })).find((x) => x.key === 'put')!.buttons!.some((b) => b && b.label === 'Restart…');
    expect(has(4000)).toBe(true); expect(has(100)).toBe(false);
  });
  it('can only be looked at without the right', () => { for (const s of steps(facts({ members: on, run, saved, guests: [g(100)] }), 0, 'Only root')) for (const b of s.buttons ?? []) expect(b && b.no).toBe('Only root'); });
  it('sort the guests by what the installation does', () => expect(guestFate(facts({ saved, guests: [g(100), g(101), g(9)] }))).toEqual({ lost: [g(100)], kept: [g(101)], unknown: [g(9)], moved: [] }));
  it('find the guests that are elsewhere', () => expect(toBringBack(facts({ run }), [{ ...g(100), node: 'n1' }, { ...g(5), node: 'n1' }])).toHaveLength(1));
});

describe('its OSDs, before it goes', () => {
  for (const mode of ['rebuild', 'remove'] as const) it(`give their data to the others first (${mode})`, () => {
    const at = (o: object, c: object = {}, m = on) => facts({ mode, members: m, run, saved, osds: [osd(o)], ceph: C(c) });
    expect(states(at({}))).toMatchObject({ empty: 'now', off: 'wait' });
    expect(labels(at({}), 'empty')).toEqual(["Move Ceph's data to other nodes…"]);
    expect(steps(at({})).find((x) => x.key === 'off')!.buttons![0]).toMatchObject({ no: expect.stringContaining('still part of Ceph') });
    expect(labels(at({ isIn: false }, { moving: 4, short: 2 }), 'empty')).toEqual(['Use its OSDs again…']);
    expect(labels(at({ isIn: false }), 'empty')).toContain('Remove its OSDs…');
    expect(labels(at({ up: false }, {}, facts().members), 'empty')).toEqual(['Let Ceph rebuild its copies…']);
    expect(removeBlock(at({ up: false, isIn: false }, {}, facts().members))).toContain('still part of Ceph');
  });
  it('can go on with a copy less only when the others cannot take it', () => {
    const at = (c: object, o: object = {}) => facts({ members: on, run, saved, osds: [osd(o)], ceph: C(c) }), less = 'Go on with a copy less…';
    expect(labels(at({ no: 'x' }), 'empty')).toEqual([less]);
    expect(labels(at({ short: 9 }, { isIn: false }), 'empty')).toContain(less);
    expect(labels(at({}), 'empty')).not.toContain(less); expect(labels(at({ moving: 1 }, { isIn: false }), 'empty')).not.toContain(less);
    expect(labels(at({ short: 9, held: ['norecover'] }, { isIn: false }), 'empty')).not.toContain(less);
    expect(labels(at({ ok: false }), 'empty')).toEqual([]);
  });
  it('says that a copy is missing until its new disks are filled', () => {
    const f = facts({ run, saved, ceph: C({ short: 9 }) });
    expect(JSON.stringify(removeDialog(f).facts)).toContain('until n3 is back and its disks are filled'); expect(JSON.stringify(removeDialog(facts({ run, saved, ceph: C() })).facts)).not.toContain('filled');
    const back = (short: number) => steps(facts({ members: on, saved, run: { ...run, ceph: { osds: [1], services: [] }, done: { removed: 1, joined: 2, settings: 3 } }, osds: [osd()], ceph: C({ short }) })).find((s) => s.key === 'osds')!.lines;
    expect(JSON.stringify(back(9))).toContain('still copying'); expect(back(0)).toEqual([]);
  });
  it('then stay, and the disks must not be erased', () => {
    const short = { ...run, done: { short: 1 } }, x = { run: short, saved, osds: [osd({ up: false })], ceph: C({ no: 'x', short: 9 }) };
    expect(states(facts({ ...x, members: on }))).toMatchObject({ empty: 'done', off: 'now' });
    expect(removeBlock(facts(x))).toBe(''); expect(JSON.stringify(removeDialog(facts(x)).facts)).toContain("Don't erase");
    expect(removeBlock(facts({ ...x, mode: 'remove' }))).toContain('still part of Ceph');
  });
});

describe('its disks, after it joined', () => {
  const at = (x: Partial<Facts> = {}, done: object = {}) => facts({ members: on, saved, run: { ...run, ceph: { osds: [1, 2], services: [] }, done: { removed: 1, joined: 2, settings: 3, ...done } }, ceph: C({ host: false }), ...x });
  const finish = (f: Facts) => steps(f).at(-1)!.buttons!.find((b) => b && b.label === 'Finish') as { no?: string };
  it('are expected back before it can be finished', () => {
    expect(states(at())).toMatchObject({ osds: 'now' }); expect(labels(at(), 'osds')).toEqual(['Add a disk…', 'Go on without them…']); expect(finish(at()).no).toContain('go on without them');
    expect(states(at({ osds: [osd()] }))).toMatchObject({ osds: 'now' });
    const all = at({ osds: [osd(), osd({ id: 2 })] }); expect(states(all)).toMatchObject({ osds: 'done' }); expect(finish(all).no).toBe('');
  });
  it('can be left out', () => { const f = at({}, { osds: 5 }); expect(states(f)).toMatchObject({ osds: 'skip' }); expect(finish(f).no).toBe(''); });
  it('that did not start again can be replaced', () => expect(labels(at({ osds: [osd({ up: false }), osd({ id: 2 })] }), 'osds')).toContain('Remove osd.1 from Ceph…'));
  it('are no step for a node that had none', () => expect(states(at({ run: { ...run, done: { removed: 1, joined: 2, settings: 3 } } }))).not.toHaveProperty('osds'));
});

describe('a clean rebuild', () => {
  const at = (done: object, x: Partial<Facts> = {}) => facts({ members: on, run: { ...run, clean: 1, ceph: { osds: [1], services: [['mon', 'n3']] }, done }, osds: [], ceph: C(), ...x });
  const leave = (f: Facts) => steps(f).find((s) => s.key === 'ceph')!.buttons!.find((b) => b && b.label === 'Leave Ceph off…');
  const joined = { removed: 3, joined: 4, update: 5 };
  it('saves nothing and needs every guest gone', () => {
    expect(Object.keys(states(at({})))).toEqual(['current', 'empty', 'off', 'out', 'install', 'join', 'update', 'ceph', 'osds', 'back']);
    expect(states(at({}, { guests: [g(1)] }))).toMatchObject({ empty: 'now', off: 'wait' });
    expect(states(at({}))).toMatchObject({ empty: 'done', off: 'now' });
  });
  it('can leave Ceph off when Ceph answers', () => {
    expect(leave(at(joined))).toMatchObject({ no: '' });
    expect(leave(at(joined, { ceph: C({ ok: false }) }))).toMatchObject({ no: expect.stringContaining('answer') });
  });
  it('goes on once Ceph is set up or left off', () => {
    expect(states(at(joined))).toMatchObject({ ceph: 'now', osds: 'wait', back: 'wait' });
    expect(states(at({ ...joined, settings: 5 }))).toMatchObject({ ceph: 'done', osds: 'now' });
    expect(states(at({ ...joined, ceph: 5 }))).toMatchObject({ ceph: 'done', osds: 'skip', back: 'done' });
  });
  it('has no Ceph step in a cluster without it', () => expect(states(at(joined, { ceph: undefined, osds: [], run: { ...run, clean: 1, done: joined } }))).not.toHaveProperty('ceph'));
});

it('a node stays in the cluster until its Ceph services are gone', () => {
  const svcs = [{ kind: 'mon', name: 'n3', host: 'n3' }] as Facts['svcs'];
  expect(removeBlock(facts({ svcs }))).toContain('Remove its Ceph services first'); expect(removeBlock(facts({ mode: 'remove', svcs }))).toContain('Remove its Ceph services first');
});

describe('the steps of a removal', () => {
  const rm = (x: Partial<Facts>) => facts({ mode: 'remove', ...x });
  it('go from emptying to cleaning up', () => {
    expect(states(rm({ members: on, guests: [g(1)] }))).toEqual({ empty: 'now', off: 'wait', out: 'wait', clean: 'wait' });
    expect(states(rm({ members: on }))).toMatchObject({ empty: 'done', off: 'now' });
    expect(states(rm({ members: on, osds: [osd()] }))).toMatchObject({ empty: 'now', off: 'wait' });
    expect(states(rm({ members: gone, left: [] })).clean).toBe('now');
    expect(states(rm({ members: gone })).clean).toBe('done');
    expect(states(rm({ members: gone, ceph: C() })).clean).toBe('now');
  });
  it('name the guests that are gone', () => expect(JSON.stringify(steps(rm({ members: gone, left: [g(77)] })).at(-1)!.lines)).toContain('77'));
});

it('knows the same groups as the agent', () => {
  const m = /@GROUPS = qw\(([^)]*)\)/.exec(AGENT_SOURCE);
  expect(m![1].trim().split(/\s+/)).toEqual(GROUPS.map(([k]) => k));
  expect(savedGroups(saved).map((x) => x.key)).toEqual(['names', 'apt', 'users', 'disks', 'network']);
});
it('checks what is typed', () => {
  expect(pathsBad('/etc/nut\n/root/bin')).toBeUndefined(); expect(pathsBad('etc')).toContain('etc'); expect(pathsBad('/a/../b')).toBeTruthy(); expect(pathsBad('/etc/pve/x')).toBeTruthy();
  expect(addressBad('10.0.0.3')).toBeUndefined(); expect(addressBad('-oProxyCommand=x')).toBeTruthy(); expect(addressBad('a b')).toBeTruthy();
});
