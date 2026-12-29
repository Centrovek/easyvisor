import { describe, it, expect, vi } from 'vitest';

vi.mock('../app/router.svelte', () => ({ go: () => {} })); // the router needs a page

import { backupKind, parseBackupConfig, lostMounts, replaceWarning, restoreParams, volumePath } from './backups';

const VM = 'nfs:backup/vzdump-qemu-101-2026_12_20-01_00_00.vma.zst';
const CT = 'nfs:backup/vzdump-lxc-102-2026_12_20-01_00_00.tar.zst';

describe('backups', () => {
  it('tells VM and container backups apart, on files and on Proxmox Backup Server', () => {
    expect(backupKind({ volid: VM, format: 'vma.zst' })).toBe('vm');
    expect(backupKind({ volid: CT, format: 'tar.zst' })).toBe('ct');
    expect(backupKind({ volid: 'pbs:backup/vm/101/2026-12-20T01:00:00Z', format: 'pbs-vm' })).toBe('vm');
    expect(backupKind({ volid: 'pbs:backup/ct/102/2026-12-20T01:00:00Z', format: 'pbs-ct' })).toBe('ct');
    expect(backupKind({ volid: 'nfs:backup/other.tar' })).toBeNull();
  });
  it('reads the name, uid and storages from the saved config, not from its snapshots', () => {
    const c = parseBackupConfig('name: web\nmeta: creation-qemu=10.1.0,uid=abc\nscsi0: lvm:vm-101-disk-0,size=8G\n#qmdump#map:scsi0:drive-scsi0:lvm:raw:\n[before]\nname: old\n');
    expect(c).toMatchObject({ name: 'web', uid: 'abc', storages: ['lvm'], unknownStorage: false });
    expect(parseBackupConfig('#qmdump#map:scsi0:drive-scsi0:::').unknownStorage).toBe(true);
  });
  it('finds the mount points a restore would delete without bringing back', () => {
    const now = { rootfs: 'lvm:a,size=8G', mp0: 'lvm:b,mp=/data,backup=1', mp1: 'lvm:c,mp=/media,size=1T', mp2: '/mnt/host,mp=/host', mp3: 'lvm:d,mp=/new,backup=1' };
    expect(lostMounts(now, { mp0: 'lvm:b,mp=/data,backup=1', mp1: 'lvm:c,mp=/media' })).toEqual(['/media', '/new']);
  });
  it('says plainly what replacing a guest does', () => {
    const t = replaceWarning('ct', 'files', 'Dec 20', { snapshots: 1 }, ['/media']);
    expect(t).toContain('replaces files');
    expect(t).toContain("can't be undone");
    expect(t).toContain('1 snapshot is deleted');
    expect(t).toContain('gone for good: /media');
  });
  it('only sends force when restoring over the guest', () => {
    expect(restoreParams('vm', { volid: VM }, { mode: 'over', vmid: '200', storage: '', unique: '1', ha: '1' }, 101)).toEqual({ vmid: 101, archive: VM, force: 1 });
    expect(restoreParams('vm', { volid: VM }, { mode: 'new', vmid: '200', unique: '1' }, 101)).toEqual({ vmid: '200', archive: VM, unique: 1 });
    expect(restoreParams('vm', { volid: VM }, { vmid: '101' })).toEqual({ vmid: '101', archive: VM });
  });
  it('builds container and other options the way Proxmox names them', () => {
    expect(restoreParams('ct', { volid: CT }, { vmid: '102', storage: 'lvm', name: 'files', priv: '0', bwlimit: '10', start: '1' })).toEqual({ vmid: '102', ostemplate: CT, restore: 1, storage: 'lvm', hostname: 'files', unprivileged: '0', bwlimit: '10240', start: 1 });
    expect(restoreParams('vm', { volid: VM }, { vmid: '101', live: '1', start: '1', bwlimit: '0' })).toEqual({ vmid: '101', archive: VM, 'live-restore': 1, bwlimit: '0' });
  });
  it('keeps slashes in the volume path', () => {
    expect(volumePath({ node: 'pve1', storage: 'nfs', volid: VM })).toBe('/nodes/pve1/storage/nfs/content/nfs%3Abackup/vzdump-qemu-101-2026_12_20-01_00_00.vma.zst');
  });
});
