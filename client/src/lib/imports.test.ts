// Disk images and ESXi guests. OVA files are covered in files.test.ts.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../app/router.svelte', () => ({ go: () => {} })); // the router needs a page

import { setTransport } from './api';
import { createVm } from './creators';
import { formatsOf, freeDrive, importDrive, reader } from './diskimages';
import { importName, isQcow2, nameError } from './downloads';
import { form as dialogForm, type Vals } from './form.svelte';
import { importGuest, importParams, placeDisks, type Metadata } from './guestimport';
import { TYPES } from './storagetypes';

describe('names of imports', () => {
  it('takes OVA files and disk images', () => {
    for (const n of ['a.ova', 'a.qcow2', 'a.raw', 'a.vmdk']) expect(nameError('import', n)).toBeUndefined();
    for (const n of ['a.img', 'a.QCOW2', 'a.qcow2.xz', 'a.vmx']) expect(nameError('import', n)).toMatch(/lowercase/);
  });
  it('names a file as Proxmox wants it', () => {
    expect(importName('Noble.img', 'qcow2')).toBe('Noble.qcow2');
    expect(importName('disk.IMG', 'raw')).toBe('disk.raw');
    expect(importName('Old.VMDK', 'raw')).toBe('Old.vmdk');
    expect(importName('a.iso', 'raw')).toBe('a.iso');
  });
  it('knows a qcow2 image by its first bytes', async () => {
    expect(await isQcow2(new Blob([new Uint8Array([0x51, 0x46, 0x49, 0xfb, 0, 0, 0, 3])]))).toBe(true);
    expect(await isQcow2(new Blob([new Uint8Array([0xeb, 0x63, 0x90])]))).toBe(false);
    expect(await isQcow2(new Blob([]))).toBe(false);
  });
});

describe('a disk from an image', () => {
  it('writes the drive', () => {
    expect(importDrive({ storage: 'lvm', image: 'local:import/a.qcow2', bus: 'scsi', fmt: '' })).toBe('lvm:0,import-from=local:import/a.qcow2,iothread=1,discard=on');
    expect(importDrive({ storage: 'nas', image: 'local:import/a.raw', bus: 'sata', fmt: 'qcow2' })).toBe('nas:0,import-from=local:import/a.raw,format=qcow2,discard=on');
  });
  it('uses the first free drive, and says when there is none', () => {
    expect(freeDrive({ scsi0: 'x', scsi2: 'x' }, 'scsi')).toBe('scsi1');
    expect(() => freeDrive({ ide0: 1, ide1: 1, ide2: 1, ide3: 1 }, 'ide')).toThrow(/no free IDE/);
  });
  it('offers formats only where disks are files', () => {
    expect(formatsOf({ type: 'nfs' }).length).toBe(4);
    expect(formatsOf({ type: 'lvmthin' }).length).toBe(1);
    expect(formatsOf(undefined).length).toBe(1);
  });
  it('lists images only, without asking an ESXi host, and asks once', async () => {
    const asked: string[] = [];
    setTransport(async (_m, path) => {
      asked.push(path);
      return { status: 200, json: { data: path.includes('/content') ? [{ volid: 'local:import/a.qcow2' }, { volid: 'local:import/b.ova' }]
        : [{ storage: 'local', type: 'dir', active: 1 }, { storage: 'esx', type: 'esxi', active: 1 }] } };
    });
    const r = reader();
    expect((await r.images('pve1')).map(([v]) => v)).toEqual(['local:import/a.qcow2']);
    await r.images('pve1');
    expect(asked).toEqual(['/nodes/pve1/storage?content=import&enabled=1', '/nodes/pve1/storage/local/content?content=import']);
  });
});

describe('creating a VM from an image', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  async function sent(more: Vals) {
    vi.stubGlobal('document', { cookie: 'PVEAuthCookie=PVE%3Aroot%40pam%3AAA' });
    vi.stubGlobal('location', { protocol: 'https:' });
    let body = '';
    setTransport(async (_m, path, init) => {
      if (path.endsWith('/qemu')) body = init.body ?? '';
      return { status: 200, json: { data: path === '/access/ticket' ? { ticket: 't', CSRFPreventionToken: 'c' } : 'UPID:x' } };
    });
    createVm('pve1', { volid: 'local:import/a.qcow2', nodes: ['pve1'] });
    await dialogForm.spec!.submit({ name: 'a', node: 'pve1', ostype: 'l26', from: 'image', image: 'local:import/a.qcow2', cores: '1', memory: '512', storage: 'lvm', bus: 'scsi', fw: 'seabios', bridge: 'vmbr0', vmid: '120', ...more }, { files: {}, say: () => {}, onCancel: () => {} });
    return Object.fromEntries(new URLSearchParams(body));
  }
  it('starts from the copied disk, without UEFI unless asked', async () => {
    const p = await sent({});
    expect(p.scsi0).toMatch(/^lvm:0,import-from=local:import\/a\.qcow2/);
    expect(p.boot).toBe('order=scsi0;net0');
    expect(p.bios).toBeUndefined();
  });
  it('keeps the CD drive off the disk\'s place, and leaves Microsoft\'s keys out with UEFI', async () => {
    const p = await sent({ bus: 'ide', fw: 'ovmf', iso: 'local:iso/x.iso' });
    expect(p.ide0).toMatch(/import-from/);
    expect(p.ide1).toBe('local:iso/x.iso,media=cdrom');
    expect(p.boot).toBe('order=ide0;ide1;net0');
    expect(p.efidisk0).toMatch(/pre-enrolled-keys=0/);
  });
});

const DISK = 'esx:ha-datacenter/ds1/win/win';
const ESXI: Metadata = {
  'create-args': { name: 'win', cores: 2, sockets: 2, memory: 8192, ostype: 'win10', bios: 'ovmf', boot: 'order=scsi1;scsi0;net0', sata0: 'none,media=cdrom' },
  disks: { scsi1: { volid: `${DISK}_1.vmdk`, size: 5e9 }, efidisk0: 1, scsi0: { volid: `${DISK}.vmdk`, size: 6e10 } },
  net: { net0: { model: 'vmxnet3', macaddr: '00:50:56:AA:BB:CC' }, net1: { model: 'e1000', macaddr: '00:50:56:AA:BB:CD' } },
  warnings: [],
};
const base: Vals = { vmid: '130', name: 'win', cores: '2', memory: '8192', ostype: 'win10', cpu: 'host', scsihw: 'pvscsi', storage: 'lvm', bridge: 'vmbr0' };

describe('importing a guest from ESXi', () => {
  it('asks for the password when adding the host, as Proxmox refuses without one', () => {
    expect(TYPES.esxi.props.find((p) => p.k === 'password')?.req).toBe(true);
  });
  it('keeps the disks, cards and addresses as they were', () => {
    const p = importParams(ESXI, base);
    expect(p).toMatchObject({ sockets: 2, scsi0: `lvm:0,import-from=${DISK}.vmdk`, scsi1: `lvm:0,import-from=${DISK}_1.vmdk`, net0: 'vmxnet3=00:50:56:AA:BB:CC,bridge=vmbr0', boot: 'order=scsi1;scsi0;net0' });
    expect(p['live-restore']).toBeUndefined();
  });
  it('lets each disk and card differ, and keeps the boot order to what is left', () => {
    const p = importParams(ESXI, { ...base, d_scsi0: 'nas', d_scsi1: '', b_net0: '', b_net1: 'vmbr1', m_net1: 'virtio', newmac: '1', fmt: 'qcow2' }, new Set(['nas']));
    expect(p.scsi0).toBe(`nas:0,import-from=${DISK}.vmdk,format=qcow2`);
    expect(p.scsi1).toBeUndefined();
    expect(p.net0).toBeUndefined();
    expect(p.net1).toBe('virtio,bridge=vmbr1');
    expect(p.boot).toBe('order=scsi0');
    expect(() => importParams(ESXI, { ...base, d_scsi0: '', d_scsi1: '' })).toThrow(/at least one disk/);
  });
  it('prepares Windows: disks on free SATA drives, an empty VirtIO disk, and it still starts from the right one', () => {
    const p = importParams(ESXI, { ...base, prep: '1' });
    expect(p).toMatchObject({ scsihw: 'virtio-scsi-single', scsi0: 'lvm:1', sata0: 'none,media=cdrom', sata1: `lvm:0,import-from=${DISK}.vmdk`, sata2: `lvm:0,import-from=${DISK}_1.vmdk`, boot: 'order=sata2;sata1;net0' });
    const { boot: _, ...args } = ESXI['create-args'];
    expect(importParams({ ...ESXI, 'create-args': args }, { ...base, prep: '1' }).boot).toBe('order=sata1');
    const many = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`scsi${i}`, { volid: `${DISK}_${i}.vmdk` }]));
    expect(() => placeDisks({ ...ESXI, disks: many }, { ...base, prep: '1' })).toThrow(/six SATA/);
  });
  it('live import starts the VM by itself', () => {
    const p = importParams(ESXI, { ...base, live: '1', start: '1' });
    expect(p['live-restore']).toBe(1);
    expect(p.start).toBeUndefined();
  });
  it('puts an ISO in the CD drive it had, or a new one', () => {
    expect(importParams(ESXI, { ...base, iso: 'local:iso/virtio.iso' }).sata0).toBe('local:iso/virtio.iso,media=cdrom');
    const { sata0: _, ...args } = ESXI['create-args'];
    expect(importParams({ ...ESXI, 'create-args': args }, { ...base, iso: 'local:iso/virtio.iso' }).ide2).toBe('local:iso/virtio.iso,media=cdrom');
  });
  it('offers live import for ESXi, not for an OVA', async () => {
    setTransport(async () => ({ status: 200, json: { data: ESXI } }));
    const keys = async (volid: string) => { await importGuest({ volid, storage: volid.split(':')[0], node: 'pve1', content: 'import' }, ['pve1'], () => {}); return dialogForm.spec!.fields.map((f) => f.k); };
    expect(await keys('esx:ha-datacenter/ds1/win/win.vmx')).toContain('live');
    expect(dialogForm.spec!.title).toBe('Import win from esx');
    expect(await keys('local:import/win.ova')).not.toContain('live');
  });
});
