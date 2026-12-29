import { describe, expect, it } from 'vitest';
import { newRisks, unreadGroups, type FwAll } from './fwrisk';
import type { Rule } from './nodefw';

const rule = (o: Partial<Rule>): Rule => ({ pos: 0, type: 'in', action: 'ACCEPT', enable: 1, ...o });
const web = rule({ proto: 'tcp', dport: '8006' });
const ssh = rule({ macro: 'SSH' });
const ceph = rule({ macro: 'Ceph' });
const dropAll = rule({ pos: 1, action: 'DROP' });
const state = (o: Partial<FwAll> = {}): FwAll => ({ opts: { enable: 1 }, rules: [], groups: {}, ceph: false, missed: [], nodes: ['a', 'b'].map((node) => ({ node, opts: {}, rules: [] })), ...o });
const turnOn = (s: FwAll) => newRisks({ ...s, opts: { ...s.opts, enable: 0 } }, { ...s, opts: { ...s.opts, enable: 1 } });
const text = (f: { t: string }[]) => f.map((x) => x.t).join('\n');

describe('turning on the cluster firewall', () => {
  it('warns about the web interface and SSH when no rule allows them', () => {
    const f = turnOn(state());
    expect(f.map((x) => x.k)).toEqual(['w', 'w']);
    expect(text(f)).toContain('port 8006) on every node');
  });
  it('is quiet when rules allow them, or incoming traffic is allowed', () => {
    expect(turnOn(state({ rules: [web, ssh] }))).toEqual([]);
    expect(turnOn(state({ opts: { policy_in: 'ACCEPT' } }))).toEqual([]);
  });
  it('still warns about a blocking rule when incoming traffic is allowed', () =>
    expect(turnOn(state({ opts: { policy_in: 'ACCEPT' }, rules: [dropAll] })).filter((x) => x.k === 'b').length).toBe(3));
  it('looks inside security groups', () => {
    const use = rule({ type: 'group', action: 'admin' });
    expect(turnOn(state({ rules: [use], groups: { admin: [web, ssh] } }))).toEqual([]);
    expect(turnOn(state({ rules: [{ ...use, enable: 0 }], groups: { admin: [web, ssh] } })).length).toBe(2);
    expect(unreadGroups(state({ rules: [use] }))).toEqual(['admin']);
  });
  it('names only the nodes it concerns, and skips ones with their firewall off', () => {
    const s = state({ rules: [ssh], nodes: [{ node: 'a', opts: {}, rules: [web] }, { node: 'b', opts: {}, rules: [] }, { node: 'c', opts: { enable: 0 }, rules: [] }] });
    expect(text(turnOn(s))).toMatch(/8006\) on b,/);
    expect(turnOn(s).length).toBe(1);
  });
  it('mentions Ceph once, only where it is used and not allowed', () => {
    expect(turnOn(state({ rules: [web, ssh], ceph: true })).map((x) => x.t)).toEqual(['No rule allows Ceph on every node, so storage on Ceph can stop']);
    expect(turnOn(state({ rules: [web, ssh, ceph], ceph: true }))).toEqual([]);
  });
});

describe('changes while it is on', () => {
  const before = state({ rules: [web, ssh, dropAll] });
  it('warns when a block moves above the allow rules', () => {
    const f = newRisks(before, { ...before, rules: [dropAll, web, ssh] });
    expect(f.filter((x) => x.k === 'b').length).toBe(2);
  });
  it('does not repeat what was already so', () => expect(newRisks(before, { ...before, rules: [web, ssh, rule({ macro: 'HTTP' }), dropAll] })).toEqual([]));
  it('says a rule that blocks UDP cuts the nodes off from each other', () =>
    expect(text(newRisks(state(), state({ rules: [rule({ action: 'DROP', proto: 'udp' })] })))).toContain('drop out of the cluster'));
  it('warns about default policies', () => {
    const open = state({ opts: { enable: 1, policy_in: 'ACCEPT' } });
    expect(newRisks(open, state()).length).toBe(2);
    expect(text(newRisks(open, { ...open, opts: { ...open.opts, policy_out: 'DROP' } }))).toContain('Outgoing');
  });
  it('says nothing while the firewall is off', () => {
    const off = state({ opts: { enable: 0 }, rules: [web] });
    expect(newRisks(off, { ...off, rules: [dropAll] })).toEqual([]);
  });
});
