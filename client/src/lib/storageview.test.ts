import { describe, expect, it } from 'vitest';
import { contents, keptBack, whoToAsk, away, cephOf, contentFor, fullest, placesFor, room, spareSpace, suggest, troubles, usersOf, type Place, type Use } from './storageview';
import { holdsOf, ORDER, LOCAL } from './storagetypes';
import type { Disk, Stacks } from './diskrules';

const G = 1e9;
const node = (n: string, o = {}) => ({ type: 'node', node: n, status: 'online', uptime: 9999, ...o });
const st = (storage: string, n: string, o = {}) => ({ type: 'storage', storage, node: n, status: 'available', disk: 10 * G, maxdisk: 100 * G, plugintype: 'nfs', shared: 1, content: 'backup', ...o });

describe('room for each use', () => {
  const s = (storage: string, content: string, used: number, up = true) => ({ storage, type: 'nfs', content, used, total: 100, free: 100 - used, up });
  it('puts the storage with the most room first, and skips ones that do not answer', () => {
    const r = room([s('a', 'images', 60), s('b', 'rootdir,backup', 20), s('c', 'backup', 0, false)]);
    expect(r.map((x) => [x.use, x.on.map((y) => y.storage)])).toEqual([['guests', ['b', 'a']], ['backup', ['b']], ['files', []]]);
    expect(r[0].on[0].free).toBe(80);
  });
  it('goes by what can be written, and by name when that is the same', () => {
    expect(room([{ ...s('a', 'images', 10), free: 5 }, s('c', 'images', 50), s('b', 'images', 50)])[0].on.map((x) => x.storage)).toEqual(['b', 'c', 'a']);
  });
  it('leaves out storage without a size, such as an ESXi host', () => expect(room([{ ...s('x', 'images', 0), total: 0 }])[0].on).toEqual([]));
});

it('lists what a storage holds in the same order every time', () => {
  expect(contents('backup,images,iso')).toEqual(contents('iso,backup,images'));
  expect(contents('none')).toEqual([]);
});

describe('space a storage keeps back', () => {
  it('is what is neither used nor free, for a local storage of each node apart', () =>
    expect(keptBack([{ storage: 'local', active: 1, total: 100, used: 40, avail: 55 }, { storage: 'nas', shared: 1, active: 1, total: 100, used: 40, avail: 60 }, { storage: 'off', active: 0, total: 0, used: 0, avail: 0 }], 'n1')).toEqual({ 'local@n1': 5, nas: 0 }));
  it('asks as few nodes as know them all', () => {
    expect(whoToAsk([st('nas', 'n1'), st('nas', 'n2'), st('local', 'n2', { shared: 0 })])).toEqual(['n2']);
    expect(whoToAsk([st('nas', 'n1'), st('nas', 'n2'), st('pbs', 'n1', { status: 'unknown' }), st('pbs', 'n2')])).toEqual(['n1', 'n2']);
  });
});

describe('what is wrong', () => {
  it('finds nothing on a healthy storage', () => expect(troubles({ used: 50, total: 100, promised: 90, lost: [], reach: 3 })).toEqual([]));
  it('warns from 85% and is serious from 95%', () => {
    expect(troubles({ used: 85, total: 100, lost: [], reach: 1 })).toEqual([{ sev: 'w', is: 'full', pct: 85 }]);
    expect(troubles({ used: 95, total: 100, lost: [], reach: 1 })[0].sev).toBe('b');
  });
  it('says which nodes are cut off, and is serious when all are', () => {
    expect(troubles({ used: 1, total: 100, lost: ['n2'], reach: 2 })).toEqual([{ sev: 'w', is: 'away', nodes: ['n2'], all: false }]);
    expect(troubles({ used: 0, total: 0, lost: ['n1', 'n2'], reach: 0 })).toEqual([{ sev: 'b', is: 'away', nodes: ['n1', 'n2'], all: true }]);
  });
  it('warns when more was promised than fits', () => expect(troubles({ used: 1, total: 100, promised: 130, lost: [], reach: 1 })).toEqual([{ sev: 'w', is: 'promised', pct: 130 }]));
  it('does not blame a storage for a node that is off or just started', () =>
    expect(away([st('nas', 'n1', { status: 'unknown' }), st('nas', 'n2', { status: 'unknown' }), st('nas', 'n3', { status: 'unknown' })], [node('n1'), node('n2', { status: 'offline' }), node('n3', { uptime: 60 })])).toEqual(['n1']));
});

it('lists a shared storage once and a local one per node, the fullest first, unreachable ones before those', () => {
  const l = fullest([st('nas', 'n1'), st('nas', 'n2'), st('local', 'n1', { shared: 0, disk: 90 * G }), st('local', 'n2', { shared: 0, disk: 5 * G }), st('gone', 'n1', { status: 'unknown', disk: 0, maxdisk: 0 }), st('esxi', 'n1', { disk: 0, maxdisk: 0 })], [node('n1'), node('n2')]);
  expect(l.map((s) => [s.storage, s.node])).toEqual([['gone', undefined], ['local', 'n1'], ['nas', undefined], ['local', 'n2']]);
});

describe('space no storage uses', () => {
  const disk = (dev: string, o = {}) => ({ devpath: dev, size: 1000 * G, parts: [], serial: 'S' + dev, ...o }) as unknown as Disk;
  const stacks: Stacks = {
    vgs: [{ name: 'pve', size: 900 * G, free: 16 * G, on: ['/dev/sda3'] }, { name: 'ceph-1234', size: 1000 * G, free: 500 * G, on: ['/dev/sdb'] }, { name: 'big', size: 1000 * G, free: 600 * G, on: ['/dev/sdd'] }],
    thin: [{ lv: 'data', vg: 'pve', lv_size: 850 * G, used: 0 }], pools: [{ name: 'tank', size: 500 * G, alloc: 100 * G, health: 'ONLINE', on: [] }], dirs: [{ path: '/mnt/pve/usb', type: 'ext4' }],
  };
  const disks = [disk('/dev/sda', { parts: [{ devpath: '/dev/sda3', used: 'LVM' }] }), disk('/dev/sdb', { used: 'LVM', osdid: 1, 'osdid-list': [1] }), disk('/dev/sdc'), disk('/dev/sde', { size: 0 })];
  const names = (cfgs: any[]) => spareSpace(disks, stacks, cfgs, 'n1').map((s) => s.name);
  it('finds empty disks, unused pools and folders, and room in volume groups', () => expect(names([])).toEqual(['sdc', 'data', 'big', 'tank', '/mnt/pve/usb']));
  it('leaves out what a storage uses, also one that is turned off', () =>
    expect(names([{ type: 'lvmthin', vgname: 'pve', thinpool: 'data', disable: 1 }, { type: 'zfspool', pool: 'tank/vms' }, { type: 'dir', path: '/mnt/pve/usb' }, { type: 'lvm', vgname: 'big' }])).toEqual(['sdc']));
  it('counts only storages this node may use', () => expect(names([{ type: 'lvmthin', vgname: 'pve', thinpool: 'data', nodes: 'n2,n3' }])).toContain('data'));
  it('sees a folder in a ZFS pool as a use of it', () => expect(usersOf({ kind: 'zfs', name: 'tank' }, [{ type: 'dir', path: '/tank/iso' }, { type: 'dir', path: '/tanker' }], 'n1')).toHaveLength(1));
  it('names the OSD a Ceph volume group belongs to', () => {
    expect(cephOf(stacks.vgs![1], disks)).toBe('Ceph osd.1');
    expect(cephOf(stacks.vgs![0], disks)).toBe('');
  });
});

describe('suggestions', () => {
  const USES: Use[][] = [['guests'], ['backup'], ['files'], ['guests', 'backup'], ['backup', 'files'], ['guests', 'backup', 'files']];
  it('always has one for a place it offers, with only what that kind can hold', () => {
    for (const u of USES) for (const n of [undefined, 'n1']) for (const p of placesFor(u, true, n)) {
      const l = suggest(u, p as Place);
      expect(l.length, `${u} ${p}`).toBeGreaterThan(0);
      for (const a of l) {
        expect(a.content, `${u} ${p} ${a.type}`).not.toBe('');
        if (a.content !== 'none') for (const c of a.content.split(',')) expect(holdsOf(a.type), `${u} ${p} ${a.type}`).toContain(c);
        if (!a.disk) expect(n ? LOCAL : ORDER, a.type).toContain(a.type);
      }
    }
  });
  it('offers Ceph only when it is there, and a Backup Server only for backups', () => {
    expect(placesFor(['guests'], false)).not.toContain('ceph');
    expect(placesFor(['guests'], true)).not.toContain('pbs');
    expect(placesFor(['backup'], true)[0]).toBe('pbs');
  });
  it('puts ZFS first when there are disks to mirror, LVM-thin when there is one', () => {
    expect(suggest(['guests'], 'disk', 2)[0].type).toBe('zfspool');
    expect(suggest(['guests'], 'disk', 1)[0].type).toBe('lvmthin');
  });
  it('says that backups on the node itself are lost with it', () => {
    expect(suggest(['backup'], 'disk')[0].but).toBeTruthy();
    expect(suggest(['files'], 'disk')[0].but).toBeUndefined();
  });
  it('splits guest disks and files over RBD and CephFS', () => {
    expect(suggest(['guests', 'files'], 'ceph').map((a) => [a.type, a.content])).toEqual([['rbd', 'images,rootdir'], ['cephfs', 'iso,vztmpl']]);
    expect(contentFor(['guests', 'files'], 'cephfs')).toBe('iso,vztmpl');
  });
});
