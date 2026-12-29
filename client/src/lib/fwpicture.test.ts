import { describe, expect, it } from 'vitest';
import { cardsOf, guestGuard, includes, inWords, lanesOf, stepTo, type Drawing } from './fwpicture';
import { moveRule, type Rule } from './nodefw';

const rules = (...l: Partial<Rule>[]): Rule[] => l.map((o, pos) => ({ pos, type: 'in', action: 'ACCEPT', enable: 1, ...o }));
const guest = (r: Rule[], o: Partial<Drawing> = {}) => lanesOf({ rules: r, policy: { in: 'DROP', out: 'ACCEPT' }, ...o });

describe('lanes', () => {
  it('ends each direction with the default policy', () => {
    const p = guest(rules({ macro: 'SSH', source: 'dc/lan' }, { type: 'out', action: 'DROP', dest: '+dc/cameras' }));
    expect(p.in.map((l) => [l.from, l.what, l.allow])).toEqual([['alias lan', 'SSH', true], ['everything else', 'everything', false]]);
    expect(p.out.map((l) => [l.to, l.allow])).toEqual([['IP set cameras', false], ['everything else', true]]);
  });
  it('puts a security group where it is used, on the card it names, in both directions', () => {
    const p = guest(rules({ type: 'group', action: 'web', iface: 'net1' }), { groups: { web: rules({ macro: 'HTTP' }, { type: 'out', macro: 'DNS' }) } });
    expect(p.in[0]).toMatchObject({ what: 'HTTP', iface: 'net1', group: 'web' });
    expect(p.out[0]).toMatchObject({ what: 'DNS', group: 'web' });
    expect(p.in[0].rule!.pos).toBe(0);
  });
  it('says when a group could not be read, and does not guess', () => {
    const p = guest(rules({ type: 'group', action: 'web' }));
    expect(p.in[0].allow).toBeNull();
    expect(inWords(p).at(-1)).toContain('security group web');
  });
  it('keeps rules that are off, but gives them no say', () => {
    const p = guest(rules({ enable: 0 }, { macro: 'SSH' }));
    expect(p.in.map((l) => [!!l.off, !!l.never])).toEqual([[true, false], [false, false], [false, false]]);
    const g = guest(rules({ type: 'group', action: 'web', enable: 0 }), { groups: { web: rules({ macro: 'HTTP' }) } });
    expect(g.in[0].off).toBe(true);
  });
  it('marks what an earlier rule already decides', () => {
    const p = guest(rules({ action: 'DROP' }, { macro: 'SSH' }));
    expect(p.in.map((l) => !!l.never)).toEqual([false, true]); // and no lane for the rest
    expect(guest(rules({ macro: 'SSH', source: '10.0.0.0/8' }, { macro: 'SSH' })).in[1].never).toBe(false);
    expect(guest(rules({ macro: 'SSH' }, { macro: 'SSH', source: '10.0.0.0/8', action: 'DROP' })).in[1].never).toBe(true);
  });
  it('only calls a rule covered when that is certain', () => {
    expect(includes({ proto: 'tcp' }, { proto: 'tcp', dport: '22' })).toBe(true);
    expect(includes({ proto: 'tcp' }, { macro: 'SSH' })).toBe(false);
    expect(includes({ iface: 'net0' }, {})).toBe(false);
  });
  it("reads a node's rules before the cluster's, then lets the management network in", () => {
    const p = lanesOf({ rules: rules({ macro: 'SSH' }), after: rules({ macro: 'HTTP' }), policy: { in: 'DROP', out: 'ACCEPT' }, management: true });
    expect(p.in.map((l) => l.key)).toEqual(['r0', 'c0', 'management', 'rest-in']);
    expect(lanesOf({ rules: [], policy: { in: 'ACCEPT' }, management: true }).in.map((l) => l.key)).toEqual(['rest-in']);
  });
});

describe('in words', () => {
  it('names what is open', () => expect(inWords(guest(rules({ macro: 'HTTP' }, { macro: 'SSH', source: 'dc/lan' }))))
    .toEqual(['Only this can come in: HTTP from anywhere, SSH from alias lan.', 'Anything can go out.']));
  it('names an earlier block that takes something out of it', () => expect(inWords(guest(rules({ action: 'DROP', source: '10.9.0.0/16' }, { macro: 'HTTP' })))[1])
    .toBe('Blocked before that, by an earlier rule: everything from 10.9.0.0/16.'));
  it('leaves out a block that changes nothing', () => expect(inWords(guest(rules({ macro: 'HTTP' }, { action: 'DROP', source: '10.9.0.0/16' })))[0]).toBe('Only this can come in: HTTP from anywhere.'));
  it('takes a rule for everything as the default', () => expect(inWords(guest(rules({ macro: 'SSH', action: 'DROP' }, {})))[0]).toBe('Anything can come in, except: SSH from anywhere.'));
  it('says so when nothing gets in', () => expect(inWords(guest([]))).toEqual(['Nothing can come in.', 'Anything can go out.']));
});

describe('moving a rule in the diagram', () => {
  it('goes past the next one in the same column', () => {
    const r = rules({ macro: 'SSH' }, { type: 'out' }, { type: 'out' }, { macro: 'HTTP' }), p = guest(r);
    expect([stepTo(p.in, 0, 1), stepTo(p.in, 3, -1), stepTo(p.in, 0, -1), stepTo(p.in, 3, 1)]).toEqual([3, -3, 0, 0]);
    expect(moveRule(r, 0, 3)).toMatchObject({ moveto: 4 });
    expect(moveRule(r, 3, -3)!.rules.map((x) => x.macro ?? x.type)).toEqual(['HTTP', 'SSH', 'out', 'out']);
  });
});

describe('how well a guest is guarded', () => {
  const cfg = { net0: 'virtio=BC:24:11:00:00:01,bridge=vmbr0,firewall=1', net1: 'virtio=BC:24:11:00:00:02,bridge=vmbr1' };
  it('looks at the switch, the cards and the default policy', () => {
    expect(cardsOf(cfg)).toEqual([{ id: 'net0', on: true }, { id: 'net1', on: false }]);
    expect(guestGuard({ enable: 0 }, cardsOf(cfg)).state).toBe('open');
    expect(guestGuard({ enable: 1 }, cardsOf(cfg))).toEqual({ state: 'part', why: 'Not filtered on net1' });
    expect(guestGuard({ enable: 1 }, cardsOf({ net1: cfg.net1 })).state).toBe('open');
    expect(guestGuard({ enable: 1 }, cardsOf({ net0: cfg.net0 })).state).toBe('closed');
    expect(guestGuard({ enable: 1, policy_in: 'ACCEPT' }, cardsOf({ net0: cfg.net0 })).state).toBe('part');
    expect(guestGuard(null, null).state).toBe('unknown');
  });
});
