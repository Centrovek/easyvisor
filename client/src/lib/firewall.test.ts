import { describe, it, expect } from 'vitest';
import { rulesPath, groupBase, parseRef, addrText, addrOptions, addrFields, addrValue, nameCheck, usesOf, dirOptions, CLUSTER_FW, type Place, type Ref } from './firewall';

const GUEST = '/nodes/n1/qemu/100/firewall';
const refs: Ref[] = [
  { type: 'alias', name: 'lan', ref: 'dc/lan', scope: 'dc' },
  { type: 'ipset', name: 'admins', ref: '+dc/admins', scope: 'dc' },
  { type: 'ipset', name: 'admins', ref: '+guest/admins', scope: 'guest' },
];

describe('rules path', () => {
  it('is under /rules, except for a security group', () => {
    expect(rulesPath(CLUSTER_FW)).toBe('/cluster/firewall/rules');
    expect(rulesPath(GUEST)).toBe(GUEST + '/rules');
    expect(rulesPath(groupBase('web'))).toBe('/cluster/firewall/groups/web');
  });
});

describe('names in rules', () => {
  it('tells aliases and IP sets from addresses', () => {
    expect(parseRef('+dc/admins')).toEqual({ set: true, scope: 'dc', name: 'admins' });
    expect(parseRef('lan')).toEqual({ set: false, scope: '', name: 'lan' });
    for (const x of ['192.0.2.0/24', 'fe80::1', '2001:db8::/32', '192.0.2.1-192.0.2.9', '', undefined]) expect(parseRef(x)).toBeNull();
  });
  it('says them in words', () => {
    expect(addrText('+guest/admins')).toBe('IP set admins');
    expect(addrText('dc/lan')).toBe('alias lan');
    expect(addrText('192.0.2.1')).toBe('192.0.2.1');
    expect(addrText(undefined)).toBe('anywhere');
  });
});

describe('picking an address', () => {
  const pick = (cur: string, r = refs) => {
    const [sel, box] = addrFields('source', 'From', cur, r, { any: 'anywhere' });
    return addrValue({ source: sel.def as string, source_ip: box.def as string }, 'source');
  };
  it('saves what the rule had when nothing is changed', () => {
    for (const x of ['', 'dc/lan', 'lan', '+admins', '+dc/gone', '192.0.2.0/24', 'fe80::1', 'lan,192.0.2.1']) {
      expect(pick(x)).toBe(x);
      expect(pick(x, [])).toBe(x);
    }
  });
  it('lists the current name even when it is not in the list, and says if it is gone', () => {
    expect(addrOptions('lan', refs, 'anywhere')).toContainEqual(['lan', 'alias lan']);
    expect(addrOptions('+dc/gone', refs, 'anywhere')).toContainEqual(['+dc/gone', 'IP set gone (not found)']);
  });
  it('keeps the two scopes of one name apart', () => {
    const l = addrOptions('', refs, 'anywhere').map(([, x]) => x);
    expect(l).toEqual(expect.arrayContaining(['IP set admins (cluster)', 'IP set admins (this guest)']));
  });
  it('wants an address once "an address" is picked', () => {
    const box = addrFields('source', 'From', '', refs, { any: 'anywhere' })[1];
    expect(box.show!({ source: '' })).toBe(false);
    expect(box.show!({ source: '=typed' })).toBe(true);
    expect(box.req).toBe(true);
    expect(box.check!('+admins', {})).toBeTruthy();
    expect(box.check!('192.0.2.1, 192.0.2.8', {})).toBeUndefined();
  });
});

it('checks names the way Proxmox does', () => {
  expect(nameCheck(18)('web-server_1')).toBeUndefined();
  for (const x of ['a', '1web', 'web server', 'a'.repeat(19)]) expect(nameCheck(18)(x)).toBeTruthy();
});

describe('what uses it', () => {
  const places: Place[] = [
    { label: 'cluster', base: CLUSTER_FW, rules: [{ type: 'group', action: 'web' }, { type: 'in', action: 'ACCEPT', source: '+dc/admins' }], sets: [{ name: 'admins', members: [{ cidr: 'dc/lan' }] }] },
    { label: 'vm100', base: GUEST, rules: [{ type: 'in', action: 'ACCEPT', source: '+guest/admins', dest: 'LAN' }], sets: [] },
  ];
  it('finds groups, sets and aliases', () => {
    expect(usesOf(places, { kind: 'group', name: 'web', base: CLUSTER_FW })).toEqual(['cluster']);
    expect(usesOf(places, { kind: 'ipset', name: 'admins', base: CLUSTER_FW })).toEqual(['cluster']);
    expect(usesOf(places, { kind: 'alias', name: 'lan', base: CLUSTER_FW })).toEqual(['IP set admins', 'vm100']);
  });
  it("only looks at the guest's own rules for its own sets", () => {
    expect(usesOf(places, { kind: 'ipset', name: 'admins', base: GUEST })).toEqual(['vm100']);
  });
});

describe('rule directions', () => {
  const dirs = (base: string, cur?: string) => dirOptions(base, cur).map(([d]) => d);
  it('a virtual network only has forwarded traffic, a guest has none', () => {
    expect(dirs('/cluster/sdn/vnets/lab/firewall')).toEqual(['forward']);
    expect(dirs(GUEST)).toEqual(['in', 'out']);
    expect(dirs(CLUSTER_FW)).toEqual(['in', 'out', 'forward']);
  });
});
