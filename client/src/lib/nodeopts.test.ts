import { describe, it, expect } from 'vitest';
import { nodeOptParams, wolOf, placeOf, macCheck, degCheck, keyCheck, svcOps, svcAsk, logLines, repoList, accessQuery, shortUri, monitorRisk, offNote } from './nodeopts';

const none = { mac: '', iface: '', broadcast: '', delay: '', balloon: '', lat: '', lon: '', place: '' };
describe('node options', () => {
  it('reads Wake-on-LAN with and without extras', () => { expect(wolOf({ wakeonlan: 'aa:bb,bind-interface=nic0' })).toEqual({ mac: 'aa:bb', 'bind-interface': 'nic0' }); expect(wolOf({ wakeonlan: 'mac=aa' })).toEqual({ mac: 'aa' }); expect(wolOf({})).toEqual({}); });
  it('reads a location', () => expect(placeOf({ location: 'latitude=48.2,longitude=16.3,name=Home' })).toEqual({ latitude: '48.2', longitude: '16.3', name: 'Home' }));
  it('sends what is set', () => expect(nodeOptParams({ digest: 'd' }, { ...none, mac: 'aa', iface: 'nic0', delay: '30', lat: '1', lon: '2', place: 'Attic' })).toEqual({ wakeonlan: 'aa,bind-interface=nic0', 'startall-onboot-delay': '30', location: 'latitude=1,longitude=2,name=Attic', digest: 'd' }));
  it('removes only what was there', () => expect(nodeOptParams({ wakeonlan: 'aa', 'ballooning-target': 0 }, none)).toEqual({ delete: 'wakeonlan,ballooning-target' }));
  it('keeps a zero', () => expect(nodeOptParams({}, { ...none, balloon: '0' })).toEqual({ 'ballooning-target': '0' }));
  it('refuses halves', () => { expect(() => nodeOptParams({}, { ...none, iface: 'x' })).toThrow(); expect(() => nodeOptParams({}, { ...none, lat: '1' })).toThrow(); expect(() => nodeOptParams({}, { ...none, place: 'x' })).toThrow(); });
  it('checks values', () => { expect(macCheck('1a:2b:3c:4d:5e:6f')).toBeUndefined(); expect(macCheck('1a-2b')).toBeTruthy(); expect(degCheck(90)('-48.5')).toBeUndefined(); expect(degCheck(90)('91')).toBeTruthy(); });
});
it('subscription keys', () => { expect(keyCheck(' pve2c-0123456789 ')).toBeUndefined(); expect(keyCheck('pve8p-arm-0123456789')).toBeUndefined(); expect(keyCheck('pve3c-0123456789')).toBeTruthy(); });

describe('services', () => {
  const on = (name: string) => ({ name, state: 'running', 'unit-state': 'enabled' });
  it('never offers to stop what the page needs', () => { for (const n of ['pveproxy', 'pvedaemon', 'pve-cluster']) expect(svcOps(on(n))).not.toContain('stop'); expect(svcOps(on('chrony'))).toContain('stop'); });
  it('offers only start for a stopped one', () => { expect(svcOps({ name: 'chrony', state: 'dead' })).toEqual(['start']); expect(svcOps({ name: 'x', state: 'dead', 'unit-state': 'masked' })).toEqual([]); });
  it('asks harder for the cluster and HA', () => {
    expect(svcAsk('restart', 'corosync').level).toBe('typed'); expect(svcAsk('stop', 'pve-ha-lrm').level).toBe('typed');
    expect(svcAsk('restart', 'pve-ha-lrm').level).toBe('quick'); expect(svcAsk('reload', 'corosync').level).toBe('quick'); expect(svcAsk('start', 'corosync').level).toBe('none');
  });
  it('drops journal markers', () => expect(logLines(['s=0ab;i=1;b=2', 'Dec 1 x', 's=0ab;i=9;b=2'])).toEqual(['Dec 1 x']));
});

describe('repositories', () => {
  const r = { files: [{ path: '/a', repositories: [{ Enabled: 1, Types: ['deb'], URIs: ['http://deb.debian.org/debian/'], Suites: ['trixie'], Components: ['main'] }, { Enabled: 0, Types: ['deb'], URIs: ['https://deb.nodesource.com/node'], Suites: ['nodistro'], Components: ['main'] }] }],
    infos: [{ path: '/a', index: '0', kind: 'origin', message: 'Debian' }, { path: '/a', index: '1', kind: 'warning', message: 'old' }, { path: '/b', index: '1', kind: 'warning', message: 'other' }] };
  it('matches notes by file and place', () => expect(repoList(r).map((x) => [x.name, x.on, x.third, x.notes])).toEqual([['Debian', true, false, []], ['deb.nodesource.com', false, true, ['old']]]));
  it('knows official hosts without an origin', () => { const l = repoList({ files: [{ path: '/a', repositories: [{ URIs: ['https://enterprise.proxmox.com/x'], Types: ['deb'] }, { URIs: ['https://notproxmox.com/x'], Types: ['deb'] }] }] }); expect(l.map((x) => x.third)).toEqual([false, true]); });
  it('says what turning one off stops', () => {
    const [deb, node] = repoList(r);
    expect(offNote(deb)).toContain('system updates'); expect(offNote(node)).toContain('Programs');
    expect(offNote({ ...deb, url: 'http://download.proxmox.com/debian/pve' })).toContain('Proxmox updates');
  });
  it('handles nothing', () => expect(repoList(null)).toEqual([]));
});

describe('access log', () => {
  const f = { q: '', method: '', only: '' as const, hours: 0 };
  it('asks for everything', () => expect(accessQuery(f, 1000)).toBe('limit=100'));
  it('adds filters', () => expect(accessQuery({ q: ' root ', method: 'PUT', only: 'errors', hours: 1 }, 10000, 'c1')).toBe('limit=100&search=root&method=PUT&min-status=400&since=6400&cursor=c1'));
  it('finds failed sign-ins whatever the method filter says', () => expect(accessQuery({ ...f, method: 'GET', only: 'signin' }, 0)).toBe('limit=100&method=POST&min-status=400&path=%2Faccess%2Fticket'));
  it('narrows to what was picked in the statistics', () => {
    expect(accessQuery({ ...f, hours: 1, pick: { user: '-', client: '::1', group: '/api2/json/nodes/{node}', span: [60, 119] } }, 10000)).toBe('limit=100&auth-id=-&auth-id-exact=1&client=%3A%3A1&path-group=%2Fapi2%2Fjson%2Fnodes%2F%7Bnode%7D&since=60&until=119');
    expect(accessQuery({ ...f, only: 'errors', pick: { status: 501 } }, 0)).toBe('limit=100&min-status=501&max-status=501');
  });
  it('shortens paths', () => { expect(shortUri('/api2/json/nodes/a%20b')).toBe('/nodes/a b'); expect(shortUri('/api2/jsonx')).toBe('/api2/jsonx'); expect(shortUri('/%zz')).toBe('/%zz'); expect(shortUri(undefined)).toBe('/'); });
});
it('monitor commands that need asking', () => { for (const c of ['quit', ' q', 'system_reset', 'stop', 'device_del x']) expect(monitorRisk(c)).toBeTruthy(); for (const c of ['info status', 'help', 'cont', 'stopcapture 1']) expect(monitorRisk(c)).toBeUndefined(); });
