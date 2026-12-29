import { describe, expect, it } from 'vitest';
import { basicOf, lineOf, partsOf, portText } from './fwlines';
import { lanesOf, oneList } from './fwpicture';
import type { Rule } from './nodefw';

const rules = (...l: Partial<Rule>[]): Rule[] => l.map((o, pos) => ({ pos, type: 'in', action: 'ACCEPT', enable: 1, ...o }));
const lines = (...l: Partial<Rule>[]) => oneList(lanesOf({ rules: rules(...l), policy: { in: 'DROP', out: 'ACCEPT' } })).map(lineOf);

describe('firewall list', () => {
  it("puts an incoming rule's ports on the host's near side and leaves the far side empty", () =>
    expect(lines({ macro: 'SSH', source: 'dc/lan', comment: 'Admin' })[0]).toMatchObject({ name: 'Admin', action: 'ACCEPT', tone: 'ok', sources: ['alias lan'], srcPorts: ['*'], hostIn: ['22 (SSH)'], protos: ['tcp'], hostOut: [], dests: [], dstPorts: [] }));
  it('puts an outgoing rule on the other side', () =>
    expect(lines({ type: 'out', action: 'REJECT', proto: 'tcp', dport: '443', sport: '1024:65535', dest: '10.0.0.1,10.0.0.2' })[0]).toMatchObject({ tone: 'warn', sources: [], hostIn: [], hostOut: ['1024:65535'], dests: ['10.0.0.1', '10.0.0.2'], dstPorts: ['443 (HTTPS)'] }));
  it('keeps the order of the rules across directions, with the defaults last', () =>
    expect(lines({ type: 'out' }, { macro: 'SSH' }, { type: 'out', macro: 'DNS' }).map((l) => l.lane.key)).toEqual(['r0', 'r1', 'r2', 'rest-in']));
  it('takes a service apart into its protocols and ports, line by line', () => {
    const l = lines({ macro: 'DNS' })[0];
    expect([l.protos, l.hostIn]).toEqual([['udp', 'tcp'], ['53 (DNS)', '53 (DNS)']]);
    expect(partsOf({ macro: 'GRE' })[0].proto).toBe('gre');
  });
  it('shows ping as a service, with its ICMP type apart', () => {
    expect(lines({ macro: 'Ping' })[0]).toMatchObject({ hostIn: ['Ping'], protos: ['icmp'], icmp: ['echo-request'] });
    expect(lines({ proto: 'icmp', dport: '8' })[0]).toMatchObject({ hostIn: ['*'], icmp: ['8'] });
  });
  it('names the service of a port only when there is one', () => {
    expect([portText('tcp', '22'), portText('udp', '22'), portText('tcp', '3128'), portText('tcp', '8006'), portText('tcp', '80,443')]).toEqual(['22 (SSH)', '22', '3128', '8006 (Proxmox)', '80,443']);
  });
  it('gives a rule that does nothing no colour', () => expect(lines({}, { macro: 'SSH' }, { enable: 0 }).map((l) => l.tone).slice(0, 3)).toEqual(['ok', 'none', 'none']));
  it("doesn't guess at a service it doesn't know", () => expect(lines({ macro: 'Brandnew' })[0]).toMatchObject({ hostIn: ['Brandnew'], protos: ['?'] }));
});

describe('basic list', () => {
  const r = (o: object) => basicOf({ pos: 0, type: 'in', action: 'ACCEPT', enable: 1, ...o });
  it('keeps source and destination as they are in the rule, whatever its direction', () => {
    expect(r({ macro: 'SSH', source: 'dc/lan' })).toMatchObject({ sources: ['alias lan'], dests: ['any'], srcPorts: ['any'], dstPorts: ['22 (SSH)'], protos: ['tcp'] });
    expect(r({ type: 'out', proto: 'tcp', dport: '9999', sport: '1024:65535', dest: '10.0.2.60' })).toMatchObject({ sources: ['any'], dests: ['10.0.2.60'], srcPorts: ['1024:65535'], dstPorts: ['9999'] });
  });
  it('gives a security group one row', () => expect(r({ type: 'group', action: 'web' })).toMatchObject({ group: 'web', action: '', sources: [], dests: [] }));
});
