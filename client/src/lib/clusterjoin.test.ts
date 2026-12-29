import { describe, it, expect } from 'vitest';
import { encodeJoin, parseJoin, linkAddress, linksOf, clusterNameCheck } from './clusterjoin';

const fp = Array(32).fill('AB').join(':');
const data = { preferred_node: 'b', totem: { cluster_name: 'home' }, nodelist: [{ name: 'a', pve_addr: '10.0.0.1', pve_fp: fp, ring0_addr: '10.0.0.1' }, { name: 'b', pve_addr: '10.0.0.2', pve_fp: fp, ring0_addr: '10.0.0.2', ring1_addr: '10.1.0.2' }] };

describe('join information', () => {
  it('describes the preferred node, and reads back', () => {
    const o = parseJoin(encodeJoin(data))!;
    expect(o).toMatchObject({ ipAddress: '10.0.0.2', fingerprint: fp, peerLinks: { 0: '10.0.0.2', 1: '10.1.0.2' }, ring_addr: ['10.0.0.2', '10.1.0.2'], totem: { cluster_name: 'home' } });
  });
  it('survives line breaks from an email', () => { const t = encodeJoin(data); expect(parseJoin(t.slice(0, 40) + '\n ' + t.slice(40))?.ipAddress).toBe('10.0.0.2'); });
  it('reads the older form without link numbers', () => expect(parseJoin(btoa(JSON.stringify({ ipAddress: 'x', fingerprint: fp, ring_addr: ['1.1.1.1'] })))?.peerLinks).toEqual({ 0: '1.1.1.1' }));
  it('refuses anything else', () => { for (const x of ['', 'hello', btoa('{}'), btoa('null'), btoa(JSON.stringify({ ipAddress: 'x', fingerprint: 'nope' }))]) expect(parseJoin(x)).toBeNull(); });
  it('says when the fingerprint is missing', () => expect(() => encodeJoin({ ...data, nodelist: [{ name: 'b' }] })).toThrow());
});
describe('links', () => {
  it('reads both ways of writing an address', () => { expect(linkAddress('address=10.0.0.1,priority=3')).toBe('10.0.0.1'); expect(linkAddress('10.0.0.1,priority=3')).toBe('10.0.0.1'); });
  it('finds only link settings', () => expect(linksOf({ name: 'x', ring0_addr: 'a', ring2_addr: 'c' })).toEqual({ 0: 'a', 2: 'c' }));
});
it('cluster names', () => { expect(clusterNameCheck('home-lab')).toBeUndefined(); expect(clusterNameCheck('a'.repeat(16))).toBeTruthy(); expect(clusterNameCheck('-x')).toBeTruthy(); expect(clusterNameCheck('my lab')).toBeTruthy(); });
