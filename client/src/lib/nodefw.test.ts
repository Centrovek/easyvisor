import { describe, expect, it } from 'vitest';
import { covers, lockout, moveRule, sameRules, optParams, portState, NODE_OPTS, optValue, type Rule } from './nodefw';

const rule = (o: Partial<Rule>): Rule => ({ pos: 0, type: 'in', action: 'ACCEPT', enable: 1, ...o });
const web = rule({ proto: 'tcp', dport: '8006' });
const dropAll = rule({ pos: 1, action: 'DROP' });

describe('which rules cover a port', () => {
  it('reads ports, lists, ranges, names and macros', () => {
    expect(covers(web, 8006)).toBe(true);
    expect(covers(rule({ proto: 'tcp', dport: '22,8000:8100' }), 8006)).toBe(true);
    expect(covers(rule({ proto: 'tcp', dport: 'ssh' }), 22)).toBe(true);
    expect(covers(rule({ macro: 'SSH' }), 22)).toBe(true);
    expect(covers(rule({ macro: 'PMG' }), 8006)).toBe(true);
    expect(covers(rule({ macro: 'HTTP' }), 8006)).toBe(false);
    expect(covers(rule({ proto: 'udp' }), 8006)).toBe(false);
    expect(covers(rule({ enable: 0 }), 8006)).toBe(false);
    expect(covers(rule({ type: 'out' }), 8006)).toBe(false);
  });
  it('lets the first match decide', () => {
    expect(portState([web, dropAll], 8006).state).toBe('open');
    expect(portState([dropAll, web], 8006).state).toBe('blocked');
    expect(portState([], 8006).state).toBe('default');
  });
});

describe('lockout warnings', () => {
  it('stays quiet when nothing gets worse', () => {
    expect(lockout([dropAll], [dropAll, rule({ macro: 'HTTP' })])).toEqual([]);
    expect(lockout([], [web])).toEqual([]);
  });
  it('warns about a rule that blocks the web interface and SSH', () => {
    const f = lockout([], [rule({ action: 'DROP' })]);
    expect(f.map((x) => x.k)).toEqual(['b', 'b']);
  });
  it('warns when moving an allow rule under a block', () => {
    const m = moveRule([web, dropAll], 0, 1)!;
    expect(lockout([web, dropAll], m.rules).some((x) => x.k === 'b' && x.t.includes('8006'))).toBe(true);
  });
  it('warns when the allow rule goes away', () => expect(lockout([web], []).map((x) => x.k)).toEqual(['w']));
  it('says who is left when a block follows a limited allow', () => {
    const f = lockout([rule({ source: '10.0.0.0/24' })], [rule({ source: '10.0.0.0/24' }), dropAll]);
    expect(f.every((x) => x.k === 'w' && x.t.includes('10.0.0.0/24'))).toBe(true);
    expect(f.length).toBe(2);
  });
  it('counts the cluster\'s rules after the node\'s', () => expect(lockout([web], [], [dropAll]).some((x) => x.k === 'b')).toBe(true));
});

describe('noticing that the rules changed', () => {
  const list = [rule({ macro: 'SSH', comment: 'admin', digest: 'a' }), rule({ pos: 1, action: 'DROP', digest: 'a' })];
  const shuffled = list.map((r) => Object.fromEntries(Object.entries(r).reverse()) as unknown as Rule);
  it('does not mind the order Proxmox lists a rule\'s fields in', () => expect(sameRules(list, shuffled)).toBe(true));
  it('does not mind other firewall settings changing', () => expect(sameRules(list, list.map((r) => ({ ...r, digest: 'b' })))).toBe(true));
  it('notices a changed, moved, added or removed rule', () => {
    expect(sameRules(list, [{ ...list[0], enable: 0 }, list[1]])).toBe(false);
    expect(sameRules(list, moveRule(list, 0, 1)!.rules)).toBe(false);
    expect(sameRules(list, list.slice(1))).toBe(false);
    expect(sameRules(list, [...list, rule({ pos: 2 })])).toBe(false);
  });
});

describe('moving a rule', () => {
  const l = [0, 1, 2].map((pos) => rule({ pos, comment: 'r' + pos }));
  it('gives the position to insert before', () => {
    expect(moveRule(l, 2, -1)!.moveto).toBe(1);
    expect(moveRule(l, 0, 1)!.moveto).toBe(2);
    expect(moveRule(l, 0, 1)!.rules.map((r) => r.comment)).toEqual(['r1', 'r0', 'r2']);
    expect(moveRule(l, 0, -1)).toBeNull();
  });
});

describe('options', () => {
  const same = (cfg: any) => Object.fromEntries(NODE_OPTS.map((o) => { const v = optValue(o, cfg).value; return [o.k, o.kind === 'bool' && v === '0' ? '' : v]; }));
  it('sends nothing when nothing changed', () => {
    expect(optParams({}, same({}))).toEqual({});
    expect(optParams({ tcpflags: 1, nf_conntrack_max: 500000 }, same({ tcpflags: 1, nf_conntrack_max: 500000 }))).toEqual({});
  });
  it('sends the change, and removes what is back to its default', () => {
    expect(optParams({ tcpflags: 1 }, { ...same({}), nosmurfs: '', log_level_in: 'info' })).toEqual({ nosmurfs: '0', log_level_in: 'info', delete: 'tcpflags' });
  });
});
