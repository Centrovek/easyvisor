import { describe, it, expect } from 'vitest';
import * as S from './sdn';

describe('waiting changes', () => {
  it('shows an object as it will be', () => {
    expect(S.next({ vnet: 'v1', tag: 10, alias: 'old', state: 'changed', pending: { tag: 20, alias: 'deleted' } })).toEqual({ vnet: 'v1', tag: 20, state: 'changed' });
  });
  it('lists every kind, with names from the waiting values', () => {
    const c = S.changesOf({ zones: [{ zone: 'z1' }], vnets: [{ vnet: 'v1', state: 'deleted' }], subnets: [{ subnet: 'z1-10.0.0.0-24', vnet: 'v1', state: 'new', pending: {} }], routeMaps: [{ state: 'new', pending: { 'route-map-id': 'rm', order: 10 } }] });
    expect(c.map((x) => `${x.what} ${x.name} ${x.state}`)).toEqual(['Virtual network v1 deleted', 'Subnet 10.0.0.0/24 in v1 new', 'Route map entry rm 10 new']);
  });
  it('names new objects that Proxmox names only in their waiting values', () => {
    const none = { zones: [], vnets: [], subnets: [], controllers: [], fabrics: [], fabricNodes: [], routeMaps: [], prefixLists: [] };
    const l = S.withNames({ ...none, fabrics: [{ state: 'new', pending: { id: 'a', protocol: 'bgp' } }, { state: 'new', pending: { id: 'b' } }, { id: 'c' }],
      fabricNodes: [{ state: 'new', pending: { fabric_id: 'a', node_id: 'n1' } }], routeMaps: [{ state: 'new', pending: { 'route-map-id': 'rm', order: 10 } }],
      prefixLists: [{ state: 'new', type: 'prefix-list', pending: { id: 'lan', entries: ['action=permit,prefix=10.0.0.0/8'] } }] });
    expect(l.fabrics.map((f) => f.id)).toEqual(['a', 'b', 'c']);
    expect(l.fabricNodes[0]).toMatchObject({ fabric_id: 'a', node_id: 'n1' });
    expect(S.byMap(l.routeMaps).map((m) => [m.id, m.entries[0].order])).toEqual([['rm', 10]]);
    expect(l.prefixLists[0].id).toBe('lan');
    expect(S.next(l.prefixLists[0]).entries).toHaveLength(1);
  });
  it('asks harder when the change can cut something off', () => {
    const one = (kind: any, state: S.State, name = 'v1') => [{ kind, what: '', name, state }];
    expect(S.applyRisk(one('vnets', 'new'), () => 0).risky).toBe(false);
    expect(S.applyRisk(one('vnets', 'deleted'), () => 0).risky).toBe(false);
    const r = S.applyRisk(one('vnets', 'deleted'), () => 1);
    expect(r.risky).toBe(true);
    expect(r.facts[0].t).toBe('v1 goes away, and 1 guest still uses it');
    expect(S.applyRisk(one('zones', 'changed', 'z1'), () => 0).risky).toBe(true);
    expect(S.applyRisk(one('fabricNodes', 'new'), () => 0).risky).toBe(true);
  });
});

describe('what an edit sends', () => {
  const old = { mtu: 1450, dns: 'pdns', nodes: 'n1' };
  it('deletes emptied settings and leaves undefined ones alone', () => {
    expect(S.params({ mtu: '', dns: undefined, nodes: 'n1,n2', ipam: '' }, old)).toEqual({ nodes: 'n1,n2', delete: 'mtu' });
  });
  it('can send delete as a list, and never deletes on create', () => {
    expect(S.params({ mtu: '', dns: '' }, old, 'list')).toEqual({ delete: ['mtu', 'dns'] });
    expect(S.params({ mtu: '', dns: '', l: [] }, null)).toEqual({});
  });
  it('keeps a zero', () => expect(S.params({ snat: 0 }, { snat: 1 })).toEqual({ snat: 0 }));
});

describe('checks', () => {
  it('knows names, networks and reserved names', () => {
    expect(S.idCheck('lab1')).toBeUndefined();
    expect(S.idCheck('toolongname')).toBeTruthy();
    expect(S.listIdCheck('a')).toBeUndefined();
    expect(S.listIdCheck('pve_x')).toMatch(/keeps/);
    expect(S.listIdCheck('MAP_VTEP_IN')).toMatch(/keeps/);
    expect(S.cidrCheck('10.0.0.0/33')).toBeTruthy();
    expect(S.cidrCheck('0.0.0.0/0')).toBeUndefined();
    expect(S.cidrCheck('fd00::/64')).toBeUndefined();
    expect(S.cidrsCheck('10.0.0.0/8, nope')).toBeTruthy();
  });
  it('limits prefix lengths to the network they are in', () => {
    expect(S.lengthCheck('24', '10.0.0.0/8')).toBeUndefined();
    expect(S.lengthCheck('7', '10.0.0.0/8')).toBeTruthy();
    expect(S.lengthCheck('64', '10.0.0.0/8')).toBeTruthy();
    expect(S.lengthCheck('64', 'fd00::/48')).toBeUndefined();
  });
});

describe('DHCP ranges', () => {
  it('reads both ways Proxmox lists them', () => {
    const t = '10.0.0.10-10.0.0.20';
    expect(S.rangeText(S.readRanges(['start-address=10.0.0.10,end-address=10.0.0.20']))).toBe(t);
    expect(S.rangeText(S.readRanges([{ 'start-address': '10.0.0.10', 'end-address': '10.0.0.20' }]))).toBe(t);
    expect(S.readRanges(undefined)).toEqual([]);
  });
  it('writes one per line, and refuses nonsense', () => {
    expect(S.parseRanges('10.0.0.10 - 10.0.0.20\n10.0.0.30-10.0.0.40')).toEqual(['start-address=10.0.0.10,end-address=10.0.0.20', 'start-address=10.0.0.30,end-address=10.0.0.40']);
    expect(S.parseRanges('fd00::10-fd00::20')).toEqual(['start-address=fd00::10,end-address=fd00::20']);
    expect(S.parseRanges('10.0.0.10')).toBeNull();
  });
});

describe('prefix lists and route maps', () => {
  it('says what an entry does, and keeps its sequence number on an edit', () => {
    expect(S.prefixText('action=permit,prefix=10.0.0.0/8,ge=16,le=24')).toBe('Take 10.0.0.0/8, only /16 to /24 inside it');
    expect(S.prefixEntry({ action: 'deny', prefix: '10.0.0.0/8', le: '' }, 'action=permit,prefix=10.0.0.0/8,le=24,seq=5')).toBe('action=deny,prefix=10.0.0.0/8,seq=5');
  });
  it('puts lines in words', () => {
    expect(S.lineText(S.MATCH, 'key=ip-address-prefix-list,value=lan')).toBe('IPv4 route is in prefix list lan');
    expect(S.lineText(S.SET, 'key=ip-next-hop-unchanged')).toBe('IPv4 next hop unchanged');
    expect(S.lineText(S.SET, 'key=new-thing,value=1')).toBe('key=new-thing,value=1');
  });
  it('groups entries in the order they are tried', () => {
    expect(S.byMap([{ 'route-map-id': 'b', order: 5 }, { 'route-map-id': 'a', order: 100 }, { 'route-map-id': 'a', order: 20 }]).map((m) => [m.id, m.entries.map((e) => e.order)])).toEqual([['a', [20, 100]], ['b', [5]]]);
  });
});

describe('fabric members', () => {
  const v = { if_eno1: '1', ip_eno1: '10.0.1.0/31', if_eno2: '', if_eno3: '1' };
  it('sends the ticked ports and keeps settings the form does not show', () => {
    expect(S.fabricIfaces(v, ['eno1', 'eno2', 'eno3'], 'openfabric', ['name=eno3,hello_multiplier=5'])).toEqual(['name=eno1,ip=10.0.1.0/31', 'name=eno3,hello_multiplier=5']);
  });
  it('sends no addresses for BGP, which refuses them', () => {
    expect(S.fabricIfaces(v, ['eno1'], 'bgp', ['name=eno1,ip=10.0.1.0/31'])).toEqual(['name=eno1']);
  });
  it('changes one WireGuard interface and leaves the rest as it was', () => {
    const node = { interfaces: ['name=wg0,listen_port=51820,public_key=abc=', 'name=wg1,listen_port=51821'], peers: ['type=internal,node=n2,node_iface=wg0,iface=wg0,skip=1', 'type=external,node=phone,iface=wg1'] };
    const r = S.wgIface(node, 'wg0', { listen_port: '5000', mtu: '' }, [{ type: 'internal', node: 'n2', node_iface: 'wg0' }, { type: 'external', node: 'router' }]);
    expect(r.interfaces).toEqual(['name=wg0,listen_port=5000,public_key=abc=', 'name=wg1,listen_port=51821']);
    expect(r.peers).toEqual(['type=external,node=phone,iface=wg1', 'type=internal,node=n2,node_iface=wg0,iface=wg0,skip=1', 'type=external,node=router,iface=wg0']);
    expect(S.wgIface(node, 'wg0', null, [])).toEqual({ interfaces: ['name=wg1,listen_port=51821'], peers: ['type=external,node=phone,iface=wg1'] });
  });
});
