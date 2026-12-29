import { describe, it, expect } from 'vitest';
import { ways, obstacle, freeSlot, places, misfits, bootsFrom, mountedAt, uses, volume, formatOf, formatsOf } from './moverules';

const ok = { name: 'web', running: false, waiting: false, inSnapshot: false, template: false };

describe('what can be done with a disk', () => {
  it('moves VM disks both ways, EFI and TPM only between storages', () => {
    expect(ways('vm', 'scsi0', 'a:vm-100-disk-0,size=32G')).toEqual(['storage', 'guest']);
    expect(ways('vm', 'efidisk0', 'a:vm-100-disk-1')).toEqual(['storage']);
    expect(ways('vm', 'tpmstate0', 'a:vm-100-disk-2')).toEqual(['storage']);
  });
  it('leaves CDs, cloud-init drives and physical disks', () => {
    for (const v of ['local:iso/a.iso,media=cdrom', 'a:vm-100-cloudinit,media=cdrom', '/dev/disk/by-id/x,size=1T', 'none,media=cdrom']) expect(ways('vm', 'ide2', v)).toEqual([]);
  });
  it('keeps a root disk in its container, and folders of the node where they are', () => {
    expect(ways('ct', 'rootfs', 'a:vm-200-disk-0,size=8G')).toEqual(['storage']);
    expect(ways('ct', 'mp0', 'a:vm-200-disk-1,mp=/data')).toEqual(['storage', 'guest']);
    expect(ways('ct', 'mp1', '/srv/x,mp=/x')).toEqual([]);
  });
  it('attaches unused disks or gives them away', () => expect(ways('ct', 'unused0', 'a:vm-200-disk-3')).toEqual(['attach', 'guest']));
});

describe('what stands in the way', () => {
  it('lets a running VM change storage, but not its TPM, nor a container', () => {
    const s = { ...ok, running: true };
    expect(obstacle('storage', 'vm', 'scsi0', s)).toBeUndefined();
    expect(obstacle('storage', 'vm', 'tpmstate0', s)).toMatch(/TPM/);
    expect(obstacle('storage', 'ct', 'mp0', s)).toMatch(/running container/);
  });
  it('gives away disks only while they are not in use', () => {
    expect(obstacle('guest', 'vm', 'scsi0', { ...ok, running: true })).toMatch(/Shut web down/);
    expect(obstacle('guest', 'vm', 'unused0', { ...ok, running: true })).toBeUndefined();
    expect(obstacle('guest', 'ct', 'mp0', { ...ok, inSnapshot: true })).toMatch(/snapshot/);
    expect(obstacle('guest', 'vm', 'scsi0', { ...ok, template: true })).toMatch(/template/);
    expect(obstacle('storage', 'vm', 'scsi0', { ...ok, inSnapshot: true })).toBeUndefined();
  });
  it('waits for pending changes', () => expect(obstacle('storage', 'vm', 'scsi0', { ...ok, waiting: true })).toMatch(/restart/));
});

describe('where it goes', () => {
  it('finds the next free place', () => {
    expect(freeSlot({ scsi0: 'x', scsi2: 'x' }, 'scsi')).toBe('scsi1');
    expect(freeSlot({ ide0: 1, ide1: 1, ide2: 1, ide3: 1 }, 'ide')).toBe('');
  });
  it('offers its own kind first, and unused container volumes only as unused', () => {
    expect(places('vm', 'sata1').map(([b]) => b)).toEqual(['sata', 'scsi', 'virtio', 'ide', 'unused']);
    expect(places('ct', 'mp0').map(([b]) => b)).toEqual(['mp', 'unused']);
    expect(places('ct', 'unused0').map(([b]) => b)).toEqual(['unused']);
  });
  it('names settings the new bus lacks', () => {
    expect(misfits('a:b,iothread=1,ssd=1', 'sata')).toEqual(['IO thread']);
    expect(misfits('a:b,iothread=1,ssd=1', 'virtio')).toEqual(['SSD emulation']);
    expect(misfits('a:b,iothread=1,ssd=1', 'unused')).toEqual([]);
  });
});

it('sees what a guest starts from and mounts', () => {
  expect(bootsFrom({ boot: 'order=scsi0;ide2' }, 'scsi0')).toBe(true);
  expect(bootsFrom({ boot: 'order=scsi0;ide2' }, 'scsi1')).toBe(false);
  expect(bootsFrom({ boot: 'c', bootdisk: 'virtio0' }, 'virtio0')).toBe(true);
  expect(mountedAt({ mp0: 'a:b,mp=/data', rootfs: 'a:c' }, '/data')).toBe('mp0');
});
it('finds a volume in a snapshot, whatever its key was then', () => {
  expect(uses({ scsi3: 'a:vm-100-disk-0,size=32G', name: 'x' }, 'a:vm-100-disk-0')).toBe(true);
  expect(uses({ scsi0: 'a:vm-100-disk-1' }, 'a:vm-100-disk-0')).toBe(false);
  expect(uses(null, 'a:x')).toBe(false);
});
it('reads volumes and formats', () => {
  expect(volume('file=nas:100/vm-100-disk-0.qcow2,size=1G')).toBe('nas:100/vm-100-disk-0.qcow2');
  expect(formatOf('nas:100/vm-100-disk-0.qcow2')).toBe('qcow2');
  expect(formatOf('a:vm-100-disk-0')).toBe('raw');
  expect(formatsOf({ formats: { supported: ['qcow2', 'raw', 'subvol'] } })).toEqual(['raw', 'qcow2']);
  expect(formatsOf({ format: [{ raw: 1, vmdk: 1 }, 'raw'] })).toEqual(['raw', 'vmdk']);
  expect(formatsOf({})).toEqual([]);
});
