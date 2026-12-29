import { describe, it, expect } from 'vitest';
import { icmpOptions, protoOptions, ruleFields, ruleParams, ruleValues, serviceOptions } from './fwrules';
import { ruleWhat } from './firewall';
import { setTransport } from './api';
import type { Vals } from './form.svelte';

const BASE = '/cluster/firewall';
const MACROS = [{ macro: 'Webmin', descr: 'Webmin traffic' }, { macro: 'BGP' }];
setTransport(async (_m: string, path: string) => ({ status: 200, json: { data: path.includes('macros') ? MACROS : [] } }));

/** What the open form would hand to its submit: the visible fields' values. */
async function filled(r?: any, change: Vals = {}): Promise<Vals> {
  const f = await ruleFields(BASE, r);
  const v: Vals = { ...Object.fromEntries(f.map((x) => [x.k, (x.def as string) ?? ''])), ...change };
  return Object.fromEntries(f.filter((x) => !x.show || x.show(v)).map((x) => [x.k, v[x.k]]));
}
const saved = async (r: any, change: Vals = {}) => ruleParams(ruleValues(await filled(r, change)));

describe('services', () => {
  it('lists what Proxmox offers, sorted, with descriptions', () =>
    expect(serviceOptions(MACROS).slice(1)).toEqual([['BGP', 'BGP'], ['Webmin', 'Webmin · Webmin traffic']]));
  it('keeps a service that is not in the list, and has the usual ones without a list', () => {
    expect(serviceOptions(MACROS, 'Old').map(([x]) => x)).toContain('Old');
    expect(serviceOptions(null).map(([x]) => x)).toContain('SSH');
  });
});

describe('ICMP types', () => {
  it('depend on the protocol', () => {
    const has = (p: string, t: string) => icmpOptions(p).some(([x]) => x === t);
    expect([has('icmp', 'echo-request'), has('ipv6-icmp', 'echo-request')]).toEqual([true, true]);
    expect([has('icmp', 'packet-too-big'), has('ipv6-icmp', 'packet-too-big')]).toEqual([false, true]);
    expect(icmpOptions('tcp')).toHaveLength(1);
  });
  it('are sent only for ICMP', async () => {
    const ping = { type: 'in', action: 'ACCEPT', proto: 'icmp', 'icmp-type': 'echo-request', enable: 1, pos: 3 };
    expect(await saved(ping)).toEqual({ type: 'in', action: 'ACCEPT', proto: 'icmp', 'icmp-type': 'echo-request', enable: 1 });
    expect(await saved(ping, { proto: 'tcp', dport: '80' })).toEqual({ type: 'in', action: 'ACCEPT', proto: 'tcp', dport: '80', enable: 1 });
    expect(await saved(ping, { macro: 'BGP' })).toEqual({ type: 'in', action: 'ACCEPT', macro: 'BGP', enable: 1 });
    expect(ruleWhat(ping)).toBe('ICMP echo-request');
    expect(ruleWhat({ proto: 'ipv6-icmp' })).toBe('ICMPv6');
  });
  it('move out of the port field of older rules, except numbers, which only fit there', async () => {
    const old = { type: 'in', action: 'DROP', proto: 'icmp', enable: 0, pos: 0 };
    expect(await saved({ ...old, dport: 'echo-request' })).toEqual({ type: 'in', action: 'DROP', proto: 'icmp', 'icmp-type': 'echo-request', enable: 0 });
    expect(await saved({ ...old, dport: '8' })).toEqual({ type: 'in', action: 'DROP', proto: 'icmp', dport: '8', enable: 0 });
  });
});

describe('copying and editing a rule', () => {
  const r = { type: 'out', action: 'REJECT', proto: 'udp', dport: '53,853', sport: '1024:65535', source: '192.0.2.0/24', dest: '192.0.2.1', iface: 'vmbr0', log: 'info', comment: 'dns', enable: 1, pos: 4, digest: 'x' };
  it('keeps everything but its place', async () => {
    const { pos, digest, ...rest } = r;
    expect(await saved(r)).toEqual(rest);
  });
  it('hides nothing the rule uses under More options', async () => {
    expect((await ruleFields(BASE, r)).some((f) => f.more)).toBe(false);
    expect((await ruleFields(BASE)).some((f) => f.more)).toBe(true);
  });
  it('names what an edit empties', async () => {
    const p = ruleParams(ruleValues(await filled(r, { log: 'nolog', comment: '' })), true);
    expect(String(p.delete).split(',').sort()).toEqual(['comment', 'icmp-type', 'log', 'macro']);
  });
  it('keeps an unusual protocol', () => expect(protoOptions('142').at(-1)).toEqual(['142', '142']));
});
