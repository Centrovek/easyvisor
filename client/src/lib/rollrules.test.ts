import { describe, it, expect } from 'vitest';
import { AGENT_SOURCE } from './agentproto';
import { atWork, blockers, inOrder, isActive, isOver, pauseBad, pauseOf, rollSteps, startDialog, startsAt, STEPS, took, waitText, type NodeRun, type RollCheck, type RollStatus } from './rollrules';

const b = { again: () => {}, skip: () => {}, log: () => {}, no: '' };
const plan = { id: 'x', nodes: ['a', 'b'], started: 0, pause: 10 as number | null, strict: 1, restart: 1, others: 'move' as const };
const status = (nodes: NodeRun[], o: Partial<RollStatus> = {}): RollStatus => ({ now: 1000, plan, online: { a: 1, b: 1 }, nodes, waits: '', ...o });

describe('a rolling upgrade as steps', () => {
  it('knows the steps the agent does, in its order', () => expect(AGENT_SOURCE).toContain(`my @STEPS = qw(${STEPS.map(([k]) => k).join(' ')});`));
  it('shows what is done, going on and waiting', () => {
    const s = status([{ node: 'a', state: 'running', step: 'upgrade', started: 700, steps: { check: { from: 700, to: 760, note: '3 packages to install' }, away: { from: 760, to: 900, warn: ['web stays here'] }, upgrade: { from: 900, note: 'Installing' } } }, { node: 'b', state: 'waiting' }]);
    const [a, n] = rollSteps(s, b);
    expect([a.state, a.time, n.state, n.text, n.steps]).toEqual(['now', '5 min', 'wait', undefined, undefined]);
    expect(a.steps!.map((x) => x.state)).toEqual(['done', 'done', 'now', 'wait', 'wait', 'wait']);
    expect(a.steps![1].lines).toEqual([{ text: 'web stays here', tone: 'warn' }]);
    expect(a.steps![2].time).toBe('2 min');
    expect([isActive(s), isOver(s), atWork(s)?.node]).toEqual([true, false, 'a']);
  });
  it('offers a way on when a node stopped, and says why', () => {
    const [a] = rollSteps(status([{ node: 'a', state: 'stopped', step: 'health', why: 'Ceph is ill', upid: 'UPID:a:', steps: {} }]), b);
    expect([a.state, a.text, a.buttons!.map((x) => x.label)]).toEqual(['bad', 'Ceph is ill', ['Try again', 'Skip this node', 'Upgrade log']]);
    expect(a.steps!.map((x) => x.state)).toEqual(['wait', 'wait', 'wait', 'wait', 'bad', 'wait']);
  });
  it('says that a node is away while it restarts', () => {
    const at = (step: NodeRun['step']) => rollSteps(status([{ node: 'a', state: 'running', step }], { online: { a: 0 } }), b)[0].text;
    expect(at('restart')).toMatch(/^Restarting/);
    expect(at('upgrade')).toMatch(/^Offline/);
  });
  it('says which guests a restart waits for', () => {
    const g = (vmid: number, o: object = {}) => ({ type: 'qemu', id: `qemu/${vmid}`, vmid, name: `web${vmid}`, node: 'a', status: 'running', uptime: 5000, ...o });
    const all = [g(1), g(2, { status: 'stopped' }), g(3, { node: 'b' }), g(4, { uptime: 20 }), g(5, { name: '' })];
    const at = (o: Partial<NodeRun>, online = 1) => rollSteps(status([{ node: 'a', state: 'running', step: 'restart', steps: { restart: { from: 900 } }, boot: 'x', ...o }], { online: { a: online } }), b, all)[0].text;
    expect(at({})).toMatch(/^Waiting for guests to shut down: web1, 5\. /);
    expect(at({ boot: undefined })).toBeUndefined(); // still asking Ceph
    expect(at({ step: 'health' })).toBeUndefined();
    expect(at({}, 0)).toMatch(/^Restarting/);
  });
  it('says what the next node waits for', () => {
    const nodes: NodeRun[] = [{ node: 'a', state: 'done', ended: 900 }, { node: 'b', state: 'waiting' }];
    expect(startsAt(status(nodes, { waits: 'time' }))).toBe(1500);
    expect(rollSteps(status(nodes, { waits: 'time' }), b)[1].text).toBe('Starts in 8 min');
    expect(waitText(status(nodes, { waits: 'person' }))).toMatch(/until you press/);
    expect(waitText(status(nodes, { waits: 'pause' }))).toMatch(/^Paused/);
    expect(waitText(status(nodes))).toBe('Starts in a moment');
  });
  it('is over when no node has anything left to do', () => {
    const s = status([{ node: 'a', state: 'done', nothing: 1 }, { node: 'b', state: 'ended' }]);
    expect([isOver(s), isActive(s)]).toEqual([true, false]);
    expect(rollSteps(s, b).map((x) => [x.state, x.text])).toEqual([['done', 'Nothing to install'], ['skip', 'Not upgraded: the run was ended']]);
    expect(isOver({ now: 1, plan: null })).toBe(false);
  });
});

describe('before a rolling upgrade', () => {
  const c = (o: Partial<RollCheck>): RollCheck => ({ node: 'a', packages: 3, kernel: true, restart: '', ceph: false, ha: true, stop: [], warn: [], byha: [], move: [], stay: [], ...o });
  const o = { restart: true, others: 'move' as const, pause: 10 };
  const facts = (cs: RollCheck[], p = {}) => startDialog(cs, { ...o, ...p }, []).facts!.map((f) => f.t);
  it('puts the node of this page last', () => {
    expect(inOrder(['a', 'b', 'c'], 'a')).toEqual(['b', 'c', 'a']);
    expect(inOrder(['a', 'b'])).toEqual(['a', 'b']);
  });
  it('takes minutes, or nothing for waiting', () => {
    expect([pauseOf(''), pauseOf('0'), pauseOf(' 15 ')]).toEqual([null, 0, 15]);
    expect([pauseBad(''), pauseBad('10')]).toEqual([undefined, undefined]);
    expect([pauseBad('-1'), pauseBad('1.5'), pauseBad('soon')].every(Boolean)).toBe(true);
  });
  it('names the guests that will be interrupted', () => {
    const vm = { vmid: 1, type: 'qemu', name: 'db' }, ct = { vmid: 2, type: 'lxc', name: 'web' }, usb = { vmid: 3, type: 'qemu', name: 'usb', why: 'uses a device of this node' };
    expect(facts([c({ move: [vm, ct], stay: [usb] })])).toEqual(['a: 3 updates, then a restart', 'a: these containers restart when they move away, and again when they move back: web', 'a: these guests shut down while it restarts: usb']);
    expect(facts([c({ move: [vm, ct], stay: [usb] })], { others: 'stay' })[1]).toMatch(/shut down while it restarts: db, web, usb$/);
    expect(facts([c({ stay: [usb], kernel: false })])).toEqual(['a: 3 updates']);
  });
  it('says once what Ceph warns about already', () => {
    expect(facts([c({ cephsays: ['mon a is low on available space'] }), c({ node: 'b', cephsays: ['mon a is low on available space'] })])).toEqual(['Ceph warns already: mon a is low on available space', 'a: 3 updates, then a restart', 'b: 3 updates, then a restart']);
  });
  it('leaves nodes without updates alone, and starts with the first that has some', () => {
    const d = startDialog([c({ packages: 0, stop: ['full'] }), c({ node: 'b', packages: 1 })], o, []);
    expect([d.level, d.facts![0].t, d.facts![1].t]).toEqual(['quick', 'a: nothing to install, so it is left alone', 'b: 1 update, then a restart']);
    expect(d.body).toMatch(/starting with b\./);
    expect(startDialog([c({})], o, ['db'])).toMatchObject({ level: 'typed', name: 'a' });
  });
  it('lists what stands in the way, not counting nodes that are left alone', () => expect(blockers([c({ packages: 0, stop: ['x'] }), c({ node: 'b', stop: ['Disk full.'] })])).toBe('b: Disk full.'));
  it('shows times', () => expect([took(5), took(130), took(3900)]).toEqual(['5 s', '2 min', '1 h 5 min']));
});
