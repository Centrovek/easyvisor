import { describe, expect, it } from 'vitest';
import { packPairs, readPairs, metricPort } from './metricforms';
import { entryNode, mapEntries, pciChoices, pciEntry, usbChoice, usbEntry } from './mappings';
import { buildCpuFlags, flagLabel, readCpuFlags } from './cpuforms';
import { buildFields, fieldCheck, linePairs, notifyChanges, pairCheck, pairLines, readFields, ruleText } from './notify';
import { everyText, freeJob } from './replforms';
import { armed, buildPrio, crsText, fencing, readPrio } from './ha';
import { kibToMib, mibToKib, optionChanges, parts, readable, readColors, daysToSec, secToDays, tokenPolicy, withColor, withParts } from './clusteroptions';
import { dayOf, endOf, memberChange, tokenEnd } from './userforms';
import { mergeOlder, readLines, type Task } from './logview.svelte';
import { journalQuery, readJournal } from './journal';
import { graphs } from './graphs';
import { search } from './find';
import { fits, memoryStores, narrow } from './powerall';
import { fontProblem, readFont, saveFont } from './consolefont';
import { safeImage, safeLink } from './markdown';

describe('metric servers', () => {
  it('keeps headers through base64 JSON, accents too', () => {
    const t = 'Authorization: Bearer a:b\nX-Site: Zürich';
    expect(readPairs(packPairs(t))).toBe(t);
    expect(packPairs('')).toBe('');
    expect(readPairs('not base64!')).toBe('');
  });
  it('knows the usual ports', () => expect([metricPort('influxdb', 'udp'), metricPort('influxdb', 'http'), metricPort('graphite'), metricPort('opentelemetry')]).toEqual(['8089', '8086', '2003', '4318']));
});

describe('mappings', () => {
  const hw = [{ id: '0000:01:00.0', vendor: '0x10de', device: '0x2204', subsystem_vendor: '0x1458', subsystem_device: '0x403b', iommugroup: 14, device_name: 'RTX' }, { id: '0000:01:00.1', vendor: '0x10de', device: '0x1aef', iommugroup: -1 }];
  it('writes what Proxmox compares a PCI device with', () => {
    expect(pciEntry('pve1', '0000:01:00.0', hw)).toBe('node=pve1,path=0000:01:00.0,id=10de:2204,subsystem-id=1458:403b,iommugroup=14');
    expect(pciEntry('pve1', '0000:01:00.1', hw)).toBe('node=pve1,path=0000:01:00.1,id=10de:1aef');
    expect(pciEntry('pve1', '0000:01:00', hw)).toContain('path=0000:01:00,id=10de:2204');
  });
  it('keeps the entry of a device that is missing now', () => expect(pciEntry('pve1', '0000:09:00.0', hw, 'node=pve1,path=0000:09:00.0,id=1:2')).toBe('node=pve1,path=0000:09:00.0,id=1:2'));
  it('offers a card with several functions as a whole', () => expect(pciChoices(hw).map(([x]) => x)).toEqual(['0000:01:00', '0000:01:00.0', '0000:01:00.1']));
  it('reads and writes a USB port', () => {
    expect(usbChoice('node=a,id=1a86:7523,path=1-2')).toBe('1a86:7523@1-2');
    expect(usbEntry('a', '1a86:7523@1-2')).toBe('node=a,id=1a86:7523,path=1-2');
    expect(usbEntry('a', '1a86:7523', 'node=a,id=1a86:7523,path=1-2')).toBe('node=a,id=1a86:7523');
  });
  it('leaves nodes that are not shown alone', () => {
    expect(mapEntries(['node=a,id=1', 'node=b,id=2'], ['a'], { a: ['node=a,id=3'] })).toEqual(['node=b,id=2', 'node=a,id=3']);
    expect(entryNode('id=1,node=c')).toBe('c');
  });
});

describe('CPU models', () => {
  it('splits and joins flags', () => {
    expect(readCpuFlags('+aes;-pcid;+avx2')).toEqual({ on: ['aes', 'avx2'], off: ['pcid'] });
    expect(buildCpuFlags(['aes'], ['pcid'])).toBe('+aes;-pcid');
  });
  it('says which nodes have a flag', () => {
    expect(flagLabel({ name: 'aes', 'supported-on': ['a', 'b'] }, ['a', 'b'])).toBe('aes · every node');
    expect(flagLabel({ name: 'aes', 'supported-on': ['a'] }, ['a', 'b'])).toBe('aes · only a');
  });
});

describe('notifications', () => {
  it('sends only what changed, lists as lists', () => {
    expect(notifyChanges({ mailto: ['a@b'], comment: 'x', digest: 'd' }, { mailto: ['a@b', 'c@d'], comment: '', disable: '0' }, { disable: '0' })).toEqual({ mailto: ['a@b', 'c@d'], delete: ['comment'], digest: 'd' });
    expect(notifyChanges({ target: ['a'], digest: 'd' }, { target: ['a'], comment: '' })).toEqual({});
  });
  it('keeps a stored secret that has no value', () => {
    expect(pairLines(['name=token'])).toBe('token: ');
    expect(linePairs('token:\nnew: s3')).toEqual(['name=token', 'name=new,value=' + btoa('s3')]);
    expect(pairCheck(['token'])('token:')).toBeUndefined();
    expect(pairCheck(['token'])('other:')).toBe('other needs a value.');
  });
  it('reads headers back', () => expect(pairLines([`name=Content-Type,value=${btoa('application/json')}`])).toBe('Content-Type: application/json'));
  it('keeps conditions it has no tick box for', () => {
    const f = readFields(['exact:type=vzdump,replication', 'regex:hostname=^pve']);
    expect(f).toEqual({ events: ['vzdump', 'replication'], other: ['regex:hostname=^pve'] });
    expect(buildFields(f.events, f.other.join('\n'))).toEqual(['exact:type=vzdump,replication', 'regex:hostname=^pve']);
    expect(fieldCheck('hostname=x')).toBeTruthy();
    expect(ruleText({ 'match-severity': ['error'] })).toBe('Everything · severity error');
  });
});

describe('replication and HA', () => {
  it('takes the first free job number', () => expect(freeJob('100', ['100-0', '100-2', '101-0'])).toBe('100-1'));
  it('says how often', () => expect([everyText(), everyText('mon 02:00')]).toEqual(['every 15 minutes', 'mon 02:00']));
  it('reads and writes priorities', () => {
    expect(readPrio('a:2,b')).toEqual([['a', '2'], ['b', '']]);
    expect(buildPrio(['a', 'b'], (n) => (n === 'a' ? '2' : ''))).toBe('a:2,b');
  });
  it('reads how failed nodes are cut off, and nothing when the options are unknown', () => {
    expect([fencing({}), fencing({ fencing: 'both' }), fencing(null)]).toEqual(['watchdog', 'both', null]);
  });
  it('knows whether HA is armed, or that Proxmox is too old to say', () => {
    expect(armed([{ type: 'fencing', 'armed-state': 'disarmed', resource_mode: 'freeze' }])).toEqual({ state: 'disarmed', mode: 'freeze' });
    expect(armed([{ type: 'quorum' }])).toBeNull();
    expect(crsText({ ha: 'static', 'ha-auto-rebalance': '1' })).toBe('by the CPU and memory guests are given, rebalances by itself');
  });
});

describe('cluster options', () => {
  it('reads text and split-up settings alike', () => {
    expect(parts('secure,network=10.0.0.0/24', 'type')).toEqual({ type: 'secure', network: '10.0.0.0/24' });
    expect(parts({ lower: 200, unique: true })).toEqual({ lower: '200', unique: '1' });
  });
  it('keeps parts the form does not know', () => expect(withParts({ lower: 200, upper: 900 }, { lower: '300' })).toBe('lower=300,upper=900'));
  it('sends nothing when nothing changed', () => {
    const o = { migration: { type: 'secure' }, 'next-id': 'lower=200', 'registered-tags': ['a', 'b'], keyboard: 'de' };
    expect(optionChanges(o, { migration: 'type=secure', 'next-id': 'lower=200', 'registered-tags': 'a;b', keyboard: 'de', ha: '' }, { migration: 'type' })).toEqual({});
    expect(optionChanges({ migration: 'secure' }, { migration: 'type=secure' }, { migration: 'type' })).toEqual({});
    expect(optionChanges(o, { keyboard: '', 'next-id': '' })).toEqual({ delete: 'keyboard,next-id' });
  });
  it('changes one tag color and keeps the rest', () => {
    const s = { shape: 'full', 'color-map': 'prod:ff0000:ffffff;test:00ff00' };
    expect(readColors(s).prod).toEqual({ bg: '#ff0000', fg: '#ffffff' });
    expect(withColor(s, 'test', { bg: '#0000ff' })).toBe('shape=full,color-map=prod:ff0000:ffffff;test:0000ff');
    expect(withColor({ 'color-map': 'test:00ff00' }, 'test', null)).toBe('');
    expect([readable('#ffff00'), readable('#000080')]).toEqual(['#000000', '#ffffff']);
  });
  it('turns speeds around without drifting', () => { expect(kibToMib(mibToKib('1.5'))).toBe('1.5'); expect(kibToMib('0')).toBe(''); });
});

describe('API token rules', () => {
  it('reads them from text or parts', () => {
    expect(tokenPolicy('max-lifetime=86400,default-to-max-lifetime=1')).toEqual({ max: 86400, expiry: true, privsep: false, fill: true, noExtend: false, extendOnNew: false });
    expect(tokenPolicy(undefined)).toMatchObject({ max: 0, expiry: false });
    expect(tokenPolicy({ 'default-to-max-lifetime': 1, 'require-privilege-separation': true })).toMatchObject({ fill: false, privsep: true });
  });
  it('turns days around without drifting', () => { expect(secToDays(daysToSec('0.5'))).toBe('0.5'); expect(secToDays(7776000)).toBe('90'); });
  it('never asks for more than the longest lifetime, and leaves an unchanged end alone', () => {
    const now = endOf('2027-03-01') - 40000, max = 2 * 86400, last = dayOf(now + max);
    expect(tokenEnd(last, max, undefined, now)).toBe(now + max - 300);
    expect(tokenEnd('2027-03-01', max, undefined, now)).toBe(endOf('2027-03-01'));
    const old = now + 9 * 86400;
    expect(tokenEnd(dayOf(old), max, old, now)).toBe(old);
    expect(tokenEnd('', max, undefined, now)).toBe(0);
  });
});

describe('bulk start and stop', () => {
  const g = (x: object) => ({ type: 'qemu', id: '', ...x }) as any;
  it('filters by node, tag, pool and HA', () => {
    const l = [g({ vmid: 1, node: 'a', tags: 'prod;web', pool: 'p', hastate: 'started' }), g({ vmid: 2, node: 'b', tags: 'production' })];
    const ids = (v: object) => narrow(l, v).map((x) => x.vmid);
    expect(ids({})).toEqual([1, 2]); expect(ids({ tag: 'prod' })).toEqual([1]); expect(ids({ node: 'b' })).toEqual([2]);
    expect(ids({ pool: 'p', node: 'b' })).toEqual([]); expect(ids({ ha: 'no' })).toEqual([2]);
  });
  it('offers only storages every node has', () => {
    const s = (storage: string, node: string, content = 'images', status = 'available') => g({ type: 'storage', storage, node, content, status });
    const l = [s('nas', 'a'), s('nas', 'b'), s('local', 'a'), s('iso', 'a', 'iso'), s('iso', 'b', 'iso'), s('off', 'a'), s('off', 'b', 'images', 'unknown')];
    expect(memoryStores(l, ['a', 'b'])).toEqual(['nas']); expect(memoryStores(l, ['a'])).toEqual(['local', 'nas', 'off']);
  });
});

describe('console text', () => {
  it('uses the names of the Proxmox console, and drops empty ones', () => {
    const m = new Map([['pve-xterm-lineHeight', '1.2']]);
    const box = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    saveFont({ ...readFont(box), fontSize: '18', lineHeight: ' ' }, box);
    expect([...m]).toEqual([['pve-xterm-fontSize', '18']]);
  });
  it('refuses values that would break the console', () => {
    const f = { fontSize: '', fontFamily: '', letterSpacing: '', lineHeight: '' };
    expect(fontProblem(f)).toBe(''); expect(fontProblem({ ...f, fontSize: 'big' })).toMatch('Size'); expect(fontProblem({ ...f, lineHeight: '0.5' })).toMatch('Line'); expect(fontProblem({ ...f, letterSpacing: '1.5' })).toMatch('letters');
  });
});

describe('users and pools', () => {
  it('ends at the end of the day, and keeps an unchanged time', () => {
    const t = endOf('2027-03-01');
    expect(dayOf(t)).toBe('2027-03-01');
    expect(new Date(t * 1000).getHours()).toBe(23);
    expect(endOf('2027-03-01', t - 5000)).toBe(t - 5000);
    expect(endOf('', t)).toBe(0);
  });
  it('finds who joins and who leaves', () => expect(memberChange(['1', '2'], ['2', '3'])).toEqual({ add: ['3'], drop: ['1'] }));
});

describe('logs and tasks', () => {
  const T = (upid: string, starttime: number) => ({ upid, starttime }) as Task;
  it('keeps only the span every full page covers', () => {
    const r = mergeOlder([[T('a', 100), T('b', 90)], [T('c', 95), T('d', 10)], [T('e', 5)]], 2);
    expect(r.tasks.map((t) => t.upid)).toEqual(['a', 'c', 'b']);
    expect(r.next).toBe(90);
    expect(mergeOlder([[T('e', 5)]], 2)).toEqual({ tasks: [T('e', 5)], next: null });
  });
  it('reads a long log in pages', async () => {
    const asked: string[] = [];
    const l = await readLines('/log', 3, async (p) => { asked.push(p); return asked.length === 1 ? Array.from({ length: 5000 }, (_, n) => ({ n, t: 'x' })) : [{ n: 1, t: 'end' }]; });
    expect(l.length).toBe(5001);
    expect(asked).toEqual(['/log?start=3&limit=5000', '/log?start=5003&limit=5000']);
  });
  it('drops the cursors around the system log', () => {
    expect(readJournal(['s=ab12;i=1;b=c', 'Dec 1 pve1 x', 's=ab12;i=2;b=c'])).toEqual({ lines: ['Dec 1 pve1 x'], first: 's=ab12;i=1;b=c' });
    expect(readJournal(null)).toEqual({ lines: [], first: undefined });
    expect(journalQuery({ before: 's=a;i=1' })).toBe('lastentries=500&endcursor=s%3Da%3Bi%3D1');
    expect(journalQuery({ from: '2026-12-01', to: '2026-12-01' })).toMatch(/^since=\d+&until=\d+$/);
  });
});

it('leaves gaps in graphs where Proxmox has no value', () => {
  const g = graphs([{ time: 1, cpu: 0.5 }, { time: 2 }], 'node');
  expect(g[0].series).toEqual([{ label: 'used', points: [50, null] }]);
});

it('finds guests by name, ID and tag, best first', () => {
  const l: any[] = [{ type: 'qemu', vmid: 100, name: 'web', node: 'a', id: 'q' }, { type: 'lxc', vmid: 110, name: 'old-web', node: 'a', tags: 'prod', id: 'l' }, { type: 'storage', storage: 'web-nfs', node: 'a', id: 's1' }, { type: 'storage', storage: 'web-nfs', node: 'b', id: 's2' }];
  expect(search(l, 'web').map((h) => h.path)).toEqual(['vm/100', 'storage/web-nfs', 'ct/110']);
  expect(search(l, '11').map((h) => h.path)).toEqual(['ct/110']);
  expect(search(l, 'prod container').map((h) => h.path)).toEqual(['ct/110']);
  expect(search(l, ' ')).toEqual([]);
});

it('offers only guests the bulk action makes sense for', () => {
  const g = (o: object) => ({ type: 'qemu', status: 'running', ...o }) as any;
  expect(fits('shutdown', g({}))).toBe(true);
  expect(fits('start', g({}))).toBe(false);
  expect(fits('start', g({ status: 'stopped' }))).toBe(true);
  expect(fits('suspend', g({ type: 'lxc' }))).toBe(false);
  expect(fits('shutdown', g({ lock: 'backup' }))).toBe(false);
});

it('follows only web and mail links from notes, and loads no pictures from elsewhere', () => {
  expect(safeLink('javascript:alert(1)')).toBeUndefined();
  expect(safeLink(' JaVaScript:alert(1)')).toBeUndefined();
  expect(safeLink('https://example.com/a')).toBe('https://example.com/a');
  expect(safeLink('/relative')).toBeUndefined();
  expect(safeImage('https://example.com/a.png')).toBeUndefined();
  expect(safeImage('data:image/svg+xml;base64,AAAA')).toBeUndefined();
  expect(safeImage('data:image/png;base64,AAAA')).toBeTruthy();
});
