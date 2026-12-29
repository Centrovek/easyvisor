import { describe, it, expect } from 'vitest';
import { canInit, capacity, holds, isDisk, layoutError, leaves, nodesLeft, poolName, poolText, readVgs, smartText, usedFor, wipeBlock, withParts, type Stacks } from './diskrules';
import { sitsOn } from './storageview';

const none: Stacks = { vgs: [], thin: [], pools: [], dirs: [] };
const pool = (on: string[] | null, name = 'tank') => ({ ...none, pools: [{ name, size: 1, alloc: 0, health: 'ONLINE', on }] });
const disk = (o: object, parts: object[] = []) => withParts([{ devpath: '/dev/sdb', size: 4e12, osdid: -1, gpt: 1, ...o }, ...parts.map((p, i) => ({ devpath: `/dev/sdb${i + 1}`, parent: '/dev/sdb', size: 1e9, osdid: -1, ...p }))])[0];
const block = (d: any, s: Stacks, others: any[] = []) => wipeBlock(d, s, [d, ...others]);

describe('wiping', () => {
  it('allows empty disks and old data', () => {
    expect(block(disk({}), none)).toBeUndefined();
    expect(block(disk({ used: 'partitions' }, [{ used: 'ntfs' }]), none)).toBeUndefined();
    expect(block(disk({ used: 'LVM' }), none)).toBeUndefined(); // a volume group that is gone
  });
  it('refuses anything in use, also on a partition', () => {
    expect(block(disk({ used: 'partitions' }, [{ used: 'ext4', mounted: 1 }]), none)).toMatch(/sdb1 is in use/);
    expect(block(disk({ used: 'LVM', osdid: '3' }), none)).toMatch(/osd\.3/);
    expect(block(disk({ 'osdid-list': ['0', '4'] }), none)).toMatch(/osd\.0, osd\.4/);
    expect(block(disk({ osdid: -1, db: 1 }), none)).toMatch(/Ceph OSD/);
    expect(block(disk({ used: 'partitions' }, [{ used: 'BIOS boot' }, { used: 'EFI' }, { used: 'LVM' }]), { ...none, vgs: [{ name: 'pve', size: 1, free: 0, on: ['/dev/sdb3'] }] })).toMatch(/Proxmox itself/);
  });
  it('refuses a disk of a ZFS pool, however ZFS names it', () => {
    const d = disk({ used: 'partitions', serial: 'WD-ABC123', model: 'WDC', wwn: '0x5000c500abcdef01' }, [{ used: 'ZFS' }]);
    for (const n of ['sdb', '/dev/sdb1', 'ata-WDC_WD40_WD-ABC123-part1', 'wwn-0x5000c500abcdef01']) expect(block(d, pool([n])), n).toMatch(/ZFS pool tank/);
  });
  it('allows an old ZFS disk only when every pool is accounted for', () => {
    const d = disk({ used: 'ZFS' }), other = { devpath: '/dev/sdc', parts: [] };
    expect(block(d, pool(['sdc']), [other])).toBeUndefined();
    expect(block(d, pool(['dm-3']), [other])).toMatch(/isn't clear/);
    expect(block(d, pool(null))).toMatch(/isn't clear/);
    expect(block(d, { ...none, pools: null })).toMatch(/couldn't be read/);
  });
  it('does not guess when volume groups could not be read', () => expect(block(disk({ used: 'LVM' }), { ...none, vgs: null })).toMatch(/couldn't be read/));
  it('keeps the partitions a system in use starts from', () => {
    const d = disk({ used: 'partitions' }, [{ used: 'EFI' }, { used: 'LVM' }]);
    expect(wipeBlock(d, { ...none, vgs: [{ name: 'pve', size: 1, free: 0, on: ['/dev/sdb2'] }] }, [d], d.parts[0])).toMatch(/starts from/);
    expect(wipeBlock(d, none, [d], d.parts[0])).toBeUndefined();
  });
  it('checks only the partition when only that is wiped', () => {
    const d = disk({ used: 'partitions' }, [{ used: 'ext4', mounted: 1 }, { used: 'ntfs' }]);
    expect(wipeBlock(d, none, [d], d.parts[1])).toBeUndefined();
    expect(holds(d)).toEqual(['sdb1: ext4, 1.0 GB', 'sdb2: ntfs, 1.0 GB']);
  });
});

it('does not take one disk for another', () => {
  expect(isDisk('sdb1', { devpath: '/dev/sd' })).toBe(false);
  expect(isDisk('sdba1', { devpath: '/dev/sdb' })).toBe(false);
  expect(isDisk('nvme1n1p1', { devpath: '/dev/nvme1n1' })).toBe(true);
  expect(isDisk('nvme0n1', { devpath: '/dev/nvme0n' })).toBe(false);
  expect(isDisk('nvme0n1', { devpath: '/dev/nvme0n1' })).toBe(true);
  expect(isDisk('ata-X_unknown', { devpath: '/dev/sdz', serial: 'unknown', wwn: 'unknown' })).toBe(false);
});
it('gives only bare disks a partition table', () => {
  expect(canInit(disk({ gpt: 0 }))).toBe(true);
  expect(canInit(disk({ gpt: 1 }))).toBe(false);
  expect(canInit(disk({ gpt: 0, used: 'LVM' }))).toBe(false);
  expect(usedFor({ used: 'partitions' })).toBe('');
});

describe('ZFS layouts', () => {
  it('counts disks', () => {
    expect(layoutError('single', 2)).toMatch(/just one/);
    expect(layoutError('mirror', 1)).toMatch(/at least 2/);
    expect(layoutError('raid10', 5)).toMatch(/even/);
    expect(layoutError('raidz2', 4)).toBeUndefined();
    expect(layoutError('draid', 6, '3', '1')).toBeUndefined();
    expect(layoutError('draid', 6, '5', '1')).toMatch(/needs 7/);
    expect(layoutError('draid', 6, '', '1')).toMatch(/both/);
  });
  it('estimates space', () => {
    expect(capacity('mirror', [4, 3])).toBe(3);
    expect(capacity('raid10', [4, 4, 2, 2])).toBe(6);
    expect(capacity('raidz', [4, 4, 4])).toBe(8);
    expect(capacity('draid', [4, 4, 4, 4, 4], '3', '1')).toBe(12);
    expect(capacity('raidz3', [4])).toBe(0);
  });
  it('knows names ZFS keeps', () => { expect(poolName('mirror1')).toBeTruthy(); expect(poolName('c0')).toBeTruthy(); expect(poolName('tank')).toBeUndefined(); });
});

it('reads what the node reports', () => {
  expect(readVgs({ children: [{ name: 'pve', size: 9, free: 1, lvcount: 3, children: [{ name: '/dev/sda3' }] }] })).toEqual([{ name: 'pve', size: 9, free: 1, lvs: 3, on: ['/dev/sda3'] }]);
  expect(readVgs(null)).toBeNull();
  const tree = { name: 'tank', state: 'DEGRADED', errors: 'No known data errors', children: [{ name: 'tank', children: [{ name: 'mirror-0', state: 'DEGRADED', children: [{ name: 'sdb', state: 'ONLINE' }, { name: 'sdc', state: 'FAULTED', read: 3, msg: 'too many errors' }] }] }] };
  expect(leaves(tree)).toEqual(['sdb', 'sdc']);
  expect(leaves({ name: 'x' })).toEqual([]);
  expect(leaves({ children: [{ name: 'draid1:1d:3c:1s-0', children: [{ name: 'sdc' }, { name: 'sdd' }] }, { name: 'spares', children: [{ name: 'draid1-0-0' }] }] })).toEqual(['sdc', 'sdd']);
  expect(poolText(tree)).toContain('    sdc · FAULTED · 3 read errors · too many errors');
  expect(smartText({ text: ' Temperature: 30 ' })).toBe('Temperature: 30');
  expect(smartText({ attributes: [{ name: 'Power_On_Hours', raw: '12', value: 99, worst: 98, threshold: 0, fail: '-' }] })).toBe('Power On Hours: 12  (now 99, worst 98, fails at 0)');
});
it('takes a storage off one node only', () => {
  expect(nodesLeft({ nodes: 'a' }, 'a', ['a', 'b'])).toBeNull();
  expect(nodesLeft({ nodes: 'a,b' }, 'a', ['a', 'b', 'c'])).toEqual(['b']);
  expect(nodesLeft({}, 'a', ['a', 'b', 'c'])).toEqual(['b', 'c']);
  expect(nodesLeft({}, 'a', ['a'])).toBeNull();
});
it('finds the storages on something', () => {
  expect(sitsOn({ kind: 'zfs', name: 'tank' }, { type: 'zfspool', pool: 'tank/vm' })).toBe(true);
  expect(sitsOn({ kind: 'zfs', name: 'tank' }, { type: 'zfspool', pool: 'tank2' })).toBe(false);
  expect(sitsOn({ kind: 'lvm', name: 'fast' }, { type: 'lvmthin', vgname: 'fast', thinpool: 'fast' })).toBe(true);
  expect(sitsOn({ kind: 'directory', name: 'b', path: '/mnt/pve/b' }, { type: 'dir', path: '/mnt/pve/b' })).toBe(true);
});
