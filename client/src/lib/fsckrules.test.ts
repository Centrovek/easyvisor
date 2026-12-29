import { describe, it, expect, vi } from 'vitest';

vi.mock('../app/router.svelte', () => ({ go: () => {} })); // the router needs a page

import { fsckCommand, fsckDisks, fsckResult } from './fsckrules';

describe('container filesystem check', () => {
  it('offers the disks fsck can check, the root disk first', () => {
    expect(fsckDisks({ mp10: 'lvm:vm-1-disk-3,mp=/c', mp2: 'local:101/vm-101-disk-1.raw,mp=/b', rootfs: 'lvm:vm-1-disk-0,size=4G', mp0: '/srv/share,mp=/share', mp1: 'zfs:subvol-1-disk-1,mp=/z', memory: 512 }))
      .toEqual([['rootfs', '/ (rootfs, lvm:vm-1-disk-0)'], ['mp2', '/b (mp2, local:101/vm-101-disk-1.raw)'], ['mp10', '/c (mp10, lvm:vm-1-disk-3)']]);
    expect(fsckDisks({ rootfs: 'local-zfs:subvol-101-disk-0,size=8G' })).toEqual([]);
    expect(fsckDisks({ rootfs: 'local:101/subvol-101-disk-0.subvol,size=0T' })).toEqual([]);
  });
  it('gives the command', () => {
    expect(fsckCommand(101, 'mp0', true)).toBe('pct fsck 101 --device mp0 --force 1');
    expect(fsckCommand(101, 'rootfs', false)).toBe('pct fsck 101 --device rootfs');
  });
  it('explains the result', () => {
    const t = (l: string[], ok: boolean) => fsckResult(l, ok).title;
    const failed = (n: number) => [`command 'fsck -a -l /dev/pve/vm-101-disk-0' failed: exit code ${n}`];
    expect(t(['/dev/pve/vm-101-disk-0: clean, 5/262144 files'], true)).toMatch(/is clean/);
    expect(t(['/dev/x: 5/262144 files (0.0% non-contiguous)'], true)).toMatch(/no errors/);
    expect(t(failed(1), true)).toMatch(/are repaired/);
    expect(t([...failed(4), 'TASK ERROR: pct fsck failed: exit code 255'], false)).toMatch(/errors are left/);
    expect(t(failed(8), false)).toMatch(/didn't finish/);
    expect(t(["unable to run fsck for 'zfs:x' (format == subvol)"], false)).toMatch(/can't be checked/);
    expect(t(['cannot run fsck on active container'], false)).toMatch(/is running/);
  });
});
