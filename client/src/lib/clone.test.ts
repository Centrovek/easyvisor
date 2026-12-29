import { describe, it, expect } from 'vitest';
import { cloneParams, ctVolumes, failedClone, fixedIps, templateDialog } from './clonerules';
import type { GuestFacts } from './confirm.svelte';

const vm = { type: 'qemu', id: 'qemu/100', node: 'a', vmid: 100, name: 'web' };
const ct = { ...vm, type: 'lxc', id: 'lxc/101', vmid: 101 };
const v = { name: 'copy', vmid: '105', node: 'a', mode: '', snap: '', storage: '', format: '', pool: '' };
const f: GuestFacts = { running: false, critical: false, protection: false, ha: false, snapshots: 0, lastBackup: null, busy: [] };

describe('what a clone sends', () => {
  it('makes a full copy where it is by default', () => {
    expect(cloneParams(vm, v)).toEqual({ newid: '105', name: 'copy', full: 1 });
    expect(cloneParams(ct, v)).toEqual({ newid: '105', hostname: 'copy', full: 1 });
  });
  it('passes the snapshot, node, storage, format and pool', () => {
    expect(cloneParams(vm, { ...v, snap: 's1', node: 'b', storage: 'nfs', format: 'qcow2', pool: 'p' }))
      .toEqual({ newid: '105', name: 'copy', full: 1, snapname: 's1', target: 'b', storage: 'nfs', format: 'qcow2', pool: 'p' });
  });
  it('never sends storage or format for a linked copy, which Proxmox refuses', () => {
    expect(cloneParams(vm, { ...v, mode: 'clone', storage: 'nfs', format: 'raw' })).toEqual({ newid: '105', name: 'copy', full: 0 });
  });
  it('sends a speed limit in KiB/s, where 0 is no limit, for full copies only', () => {
    expect(cloneParams(vm, { ...v, bwlimit: '50' })).toMatchObject({ bwlimit: '51200' });
    expect(cloneParams(ct, { ...v, bwlimit: '0' })).toMatchObject({ bwlimit: '0' });
    expect(cloneParams(vm, { ...v, mode: 'clone', bwlimit: '50' })).not.toHaveProperty('bwlimit');
  });
  it('never sends a format for a container', () => expect(cloneParams(ct, { ...v, storage: 'nfs', format: 'raw' })).not.toHaveProperty('format'));
});

describe('what stands in the way of copying a container', () => {
  const cfg = { rootfs: 'ceph:vm-101-disk-0,size=8G', mp0: '/srv/media,mp=/media', mp1: 'volume=local-lvm:vm-101-disk-1,mp=/data', net0: 'name=eth0,ip=192.0.2.5/24,ip6=auto', net1: 'name=eth1,ip=dhcp,ip6=2001:db8::5/64' };
  it('finds its storages and the folders of the node', () => expect(ctVolumes(cfg)).toEqual({ stores: ['ceph', 'local-lvm'], binds: ['/srv/media'] }));
  it('finds fixed addresses only', () => expect(fixedIps(cfg)).toEqual(['192.0.2.5/24', '2001:db8::5/64']));
});

describe('turning a guest into a template', () => {
  it('asks once, or for the name when critical', () => {
    expect(templateDialog('VM', 'web', f)).toMatchObject({ level: 'quick' });
    expect(templateDialog('VM', 'web', { ...f, critical: true })).toMatchObject({ level: 'typed', name: 'web' });
  });
  it('says why not when it runs, has snapshots or is locked', () => {
    for (const x of [{ running: true }, { snapshots: 2 }, { lock: 'backup' }]) expect(templateDialog('VM', 'web', { ...f, ...x }).level).toBe('block');
  });
});

describe('a clone that failed', () => {
  it('only gives the reason when Proxmox cleaned up', () => {
    const d = failedClone(ct, 'copy', '105', 'storage is full', { copy: null });
    expect(d).toMatchObject({ level: 'block', body: 'storage is full', facts: [] });
  });
  it('explains a cut-off task and names both locks, with what to do', () => {
    const d = failedClone(ct, 'copy', '105', 'unexpected status', { copy: { lock: 'create' }, sourceLock: 'disk' });
    expect(d.body).toMatch(/cut off/);
    expect(d.facts?.map((f) => f.t)).toEqual([expect.stringMatching(/copy \(105\).*create.*pct unlock 105.*destroy/), expect.stringMatching(/web \(101\).*disk.*pct unlock 101/)]);
  });
  it('gives the VM command for a VM', () =>
    expect(failedClone(vm, 'copy', '105', 'x', { copy: { lock: 'clone' } }).facts?.[0].t).toMatch(/qm unlock 105/));
});
