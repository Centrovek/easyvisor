import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../app/router.svelte', () => ({ go: () => {} })); // the router needs a page

import { isImage } from './diskimages';
import { hasActs, isEsxiVm, isOva, usesIso, isoFacts } from './files';
import { disksOf, importGuest, importParams, vmName, warningText, workStorages, type Metadata } from './guestimport';
import { canDownload, downloadOf, hasFiles, listFiles, sortEntries } from './filerestore.svelte';
import { backupNowParams, mayExceed, modeEffect, whyFailed } from './backupmodes';
import { ovaError } from './downloads';
import { form as dialogForm } from './form.svelte';
import { setTransport } from './api';

const OVA: Metadata = {
  'create-args': { name: 'web 01', cores: 2, memory: 4096, ostype: 'l26', bios: 'ovmf', boot: 'order=scsi0' },
  disks: { scsi0: { volid: 'local:import/web.ova/web-disk1.vmdk', size: 8e9 }, efidisk0: 1 },
  net: { net0: { model: 'vmxnet3' }, net1: { model: 'e1000' } },
  warnings: [{ type: 'ova-needs-extracting' }, { type: 'efi-state-lost', key: 'bios', value: 'ovmf' }],
};
const form = { vmid: '120', name: 'web-01', cores: '4', memory: '2048', ostype: 'l26', cpu: 'host', scsihw: 'pvscsi', storage: 'lvm', work: 'local', bridge: 'vmbr0', start: '' };

describe('stored files', () => {
  it('offers actions for ISOs, templates and imports, not for guest disks', () => {
    expect(['iso', 'vztmpl', 'import', 'images', 'rootdir', 'snippets'].filter((content) => hasActs({ content }))).toEqual(['iso', 'vztmpl', 'import']);
  });
  it('tells whole VMs, disk images and an ESXi host\'s VMs apart', () => {
    const kinds = (volid: string) => [isOva({ content: 'import', volid }), isImage(volid), isEsxiVm({ content: 'import', volid })];
    expect(kinds('local:import/a.ova')).toEqual([true, false, false]);
    for (const x of ['qcow2', 'raw', 'vmdk']) expect(kinds(`local:import/a.${x}`)).toEqual([false, true, false]);
    expect(kinds('esxi:ha-datacenter/ds/a/a.vmx')).toEqual([false, false, true]);
  });
  it('finds an ISO in a drive, and only that ISO', () => {
    expect(usesIso({ ide2: 'local:iso/a.iso,media=cdrom,size=1G' }, 'local:iso/a.iso')).toBe(true);
    expect(usesIso({ ide2: 'local:iso/a.iso2,media=cdrom', description: 'local:iso/a.iso' }, 'local:iso/a.iso')).toBe(false);
    expect(isoFacts(['web'], ['db']).map((f) => f.t).join()).toMatch(/drive of web.*check whether db uses/);
    expect(isoFacts([], [])).toEqual([]);
  });
});

describe('making a VM from an OVA', () => {
  it('imports the disks and keeps the network card models', () => {
    expect(importParams(OVA, form)).toEqual({
      vmid: '120', name: 'web-01', cores: '4', memory: '2048', ostype: 'l26', cpu: 'host', scsihw: 'pvscsi', bios: 'ovmf', boot: 'order=scsi0',
      'import-working-storage': 'local', scsi0: 'lvm:0,import-from=local:import/web.ova/web-disk1.vmdk',
      efidisk0: 'lvm:1,efitype=4m,pre-enrolled-keys=0', net0: 'vmxnet3,bridge=vmbr0', net1: 'e1000,bridge=vmbr0',
    });
  });
  it('leaves out network cards and unpacking when not wanted', () => {
    const p = importParams(OVA, { ...form, bridge: '', work: '' });
    expect(Object.keys(p).filter((k) => /^net|working/.test(k))).toEqual([]);
  });
  it('reads disks in both forms Proxmox uses and skips what isn\'t one', () => {
    expect(disksOf({ 'create-args': {}, disks: { sata0: 'local:import/a.ova/a.vmdk', efidisk0: 1, '0': { volid: 'local:x' } } })).toEqual([{ slot: 'sata0', volid: 'local:import/a.ova/a.vmdk', size: undefined }]);
  });
  it('asks for the settings without the storage name in the volume', async () => {
    const asked: string[] = [];
    setTransport(async (_m, path) => { asked.push(path); return { status: 200, json: { data: OVA } }; });
    await importGuest({ volid: 'local:import/web.ova', storage: 'local', node: 'pve1', content: 'import' }, ['pve1'], () => {});
    expect(asked[0]).toBe('/nodes/pve1/storage/local/import-metadata?volume=import%2Fweb.ova');
    expect(dialogForm.spec?.title).toMatch(/web\.ova/);
  });
  it('explains a file that is not an OVA, and leaves other messages alone', () => {
    expect(ovaError("command 'tar -t -f /x' failed: exit code 2")).toMatch(/^This isn’t a valid OVA/);
    expect(['OK', 'timeout', 'no space left'].map(ovaError)).toEqual(['OK', 'timeout', 'no space left']);
  });
  it('makes a name Proxmox takes', () => {
    expect(vmName('My VM (old)')).toBe('My-VM-old');
    expect(vmName(undefined)).toBe('');
  });
  it('explains warnings, also ones it does not know', () => {
    expect(warningText(OVA)).toMatch(/^Its UEFI settings/);
    expect(warningText({ 'create-args': {}, warnings: [{ type: 'new-thing', key: 'x' }] })).toBe('Proxmox warns: new-thing x.');
  });
  it('unpacks only on folders, the file\'s own storage first', () => {
    const l = [{ storage: 'lvm', type: 'lvmthin', active: 1 }, { storage: 'a', type: 'dir', active: 1 }, { storage: 'nas', type: 'nfs', active: 1 }, { storage: 'off', type: 'nfs', active: 0 }];
    expect(workStorages(l, 'nas').map(([s]) => s)).toEqual(['nas', 'a']);
  });
});

describe('files in a backup', () => {
  const b = { volid: 'pbs:backup/vm/101/2026-12-20T01:00:00Z', storage: 'pbs', node: 'pve1', ctime: 1, format: 'pbs-vm' };
  const seen: string[] = [];
  const answer = (...codes: number[]) => setTransport(async (_m, path) => { seen.push(path); const status = codes.shift() ?? 200; return { status, json: status === 200 ? { data: [{ filepath: 'YQ==', text: 'a', type: 'f', leaf: 1 }] } : { message: 'starting' } }; });
  afterEach(() => { seen.length = 0; });

  it('opens only guests\' backups on Proxmox Backup Server', () => {
    expect([hasFiles(b), hasFiles({ format: 'pbs-ct' }), hasFiles({ format: 'vma.zst' })]).toEqual([true, true, false]);
  });
  it('waits for the helper VM, then lists', async () => {
    answer(503, 503);
    const waiting = vi.fn();
    expect((await listFiles(b, '/', waiting, () => false, 0)).map((e) => e.text)).toEqual(['a']);
    expect(waiting).toHaveBeenCalledTimes(2);
    expect(seen[0]).toBe('/nodes/pve1/storage/pbs/file-restore/list?volume=pbs%3Abackup%2Fvm%2F101%2F2026-12-20T01%3A00%3A00Z&filepath=%2F');
  });
  it('gives up on other errors, when closed, and in the end', async () => {
    answer(500);
    await expect(listFiles(b, '/', () => {}, () => false, 0)).rejects.toThrow(/^starting$/);
    answer(503);
    await expect(listFiles(b, '/', () => {}, () => true, 0)).rejects.toThrow();
    answer(...Array(50).fill(503));
    await expect(listFiles(b, '/', () => {}, () => false, 0)).rejects.toThrow();
  });
  it('downloads files as they are and folders packed, keeping base64 intact', () => {
    expect(downloadOf(b, { filepath: 'L2E+/w==', text: 'x.txt', type: 'f' }, true)).toEqual({ name: 'x.txt', href: expect.stringMatching(/^\/api2\/json\/.*download\?.*&filepath=L2E%2B%2Fw%3D%3D$/) });
    expect(downloadOf(b, { filepath: 'L2E=', text: 'etc', type: 'd' }, true)).toMatchObject({ name: 'etc.tar.zst', href: expect.stringMatching(/&tar=1$/) });
    expect(downloadOf(b, { filepath: 'L2E=', text: 'etc', type: 'd' }).name).toBe('etc.zip');
    expect(['f', 'h', 'd', 'v', 'l'].filter((type) => canDownload({ type }))).toEqual(['f', 'h', 'd']);
  });
  it('sorts folders first', () => {
    expect(sortEntries([{ filepath: '1', text: 'a', type: 'f', leaf: 1 }, { filepath: '2', text: 'z', type: 'd', leaf: 0 }]).map((e) => e.text)).toEqual(['z', 'a']);
  });
});

describe('backup modes', () => {
  it('never lets a backup by hand clean up older ones', () => {
    expect(backupNowParams(101, 'nfs', 'stop', false)).toMatchObject({ remove: 0, mode: 'stop' });
  });
  it('compresses with zstd unless told otherwise, and 0 is none', () => {
    expect(backupNowParams(101, 'nfs', 'stop', false).compress).toBe('zstd');
    expect(backupNowParams(101, 'nfs', 'stop', false, '0').compress).toBe('0');
  });
  it('goes past the keep limit only for people Proxmox lets do that', async () => {
    expect(backupNowParams(101, 'nfs', 'stop', true)).toMatchObject({ remove: 0, 'prune-backups': 'keep-all=1' });
    expect(backupNowParams(101, 'nfs', 'stop', false)).not.toHaveProperty('prune-backups');
    const as = (privs: object) => setTransport(async () => ({ status: 200, json: { data: { '/storage/nfs': privs } } }));
    as({ 'Datastore.Allocate': 1 });
    expect(await mayExceed('nfs')).toBe(true);
    as({ 'Datastore.AllocateSpace': 1 });
    expect(await mayExceed('nfs')).toBe(false);
  });
  it('gives the reason from the log, not "job errors"', () => {
    expect(whyFailed(['INFO: starting', 'ERROR: Backup of VM 101 failed - There is a max backup limit of 2', 'INFO: Failed at now', 'TASK ERROR: job errors'], 'job errors')).toBe('There is a max backup limit of 2');
    expect(whyFailed([], 'job errors')).toBe('job errors');
  });
  it('says what happens to VMs and containers', () => {
    expect(modeEffect('stop', 'vm')).not.toBe(modeEffect('stop', 'ct'));
  });
});
