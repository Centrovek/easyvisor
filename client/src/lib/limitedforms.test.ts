// What the forms and lists offer a user with limited rights, by the rules in
// Proxmox's own source.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const answers: Record<string, unknown> = {};
const writes: [string, string, any][] = [];
vi.mock('./api', async (real) => ({
  ...(await real<typeof import('./api')>()),
  opt: async (p: string) => answers[p] ?? null,
  write: async (m: string, p: string, d: any) => { writes.push([m, p, d]); return null; },
}));
vi.mock('../app/router.svelte', () => ({ go: () => {} })); // the router needs a page

import { form, type Opt, type Vals } from './form.svelte';
import { addDevice, createCt, createVm } from './creators';
import { editCd } from './deviceforms';
import { guestDialog, guestFacts } from './confirm.svelte';
import { installForm } from './scriptrun';
import { accept } from './scriptsetup.svelte';
import { parseScript } from './scriptparse';
import { backupsHidden, disksHidden, rights } from './rights.svelte';
import type { Perms } from './rights';

const be = (perms: Perms | null) => Object.assign(rights, { user: perms ? 'a@pve' : 'root@pam', root: !perms, perms, known: null });
beforeEach(() => { be(null); for (const k of Object.keys(answers)) delete answers[k]; writes.length = 0; answers['/nodes/pve1/network?type=any_bridge'] = [{ iface: 'vmbr0' }]; });
const choices = async (k: string, v: Vals = {}) => { const o = form.spec!.fields.find((f) => f.k === k)!.options!; return (typeof o === 'function' ? await o(v) : o) as Opt[]; };
const ids = async (k: string, v?: Vals) => (await choices(k, v)).map(([x]) => x);
const submit = (v: Vals) => form.spec!.submit(v, { files: {}, say: () => {}, onCancel: () => {} });
const USER = { 'VM.Audit': 1, 'VM.Backup': 1, 'VM.Config.CDROM': 1, 'VM.Config.Cloudinit': 1, 'VM.Console': 1, 'VM.PowerMgmt': 1 };

describe('network cards without SDN.Use', () => {
  const vm = { node: 'pve1', vmid: '100', name: 'a', ostype: 'l26', from: 'new', storage: 's', disk: '8', iso: '', cores: '1', memory: '512' };
  it('says which right is missing and makes the VM without a card', async () => {
    be({ '/vms': { 'VM.Allocate': 1 } });
    createVm('pve1');
    expect(await choices('bridge', { node: 'pve1' })).toEqual([['none', 'no network card, because you need SDN.Use on a network']]);
    await submit({ ...vm, bridge: 'none' });
    expect(writes[0][2]).not.toHaveProperty('net0');
    expect(writes[0][2].boot).toBe('order=scsi0');
  });
  it('offers the networks first to who may use them', async () => {
    createVm('pve1');
    expect(await ids('bridge', { node: 'pve1' })).toEqual(['vmbr0', 'none']);
    await submit({ ...vm, bridge: 'vmbr0' });
    expect(writes[0][2]).toMatchObject({ net0: 'virtio,bridge=vmbr0', boot: 'order=scsi0;net0' });
  });
  it('makes a container without a card', async () => {
    createCt('pve1');
    await submit({ node: 'pve1', vmid: '100', hostname: 'a', storage: 's', disk: '8', password: 'secret', keys: '', bridge: 'none', ip: 'dhcp' });
    expect(writes[0][2]).not.toHaveProperty('net0');
  });
  it('gives the reason when a card is all there is to add', async () => {
    be({ '/vms/100': { 'VM.Config.Network': 1 } });
    addDevice('qemu', 'pve1', 100, {});
    expect(await ids('kind')).toEqual(['net']);
    expect(await choices('bridge')).toEqual([['', 'You need SDN.Use.']]);
  });
});

describe('devices', () => {
  it('offers only what the user may add', async () => {
    be({ '/vms/100': USER });
    addDevice('qemu', 'pve1', 100, {});
    expect(await ids('kind')).toEqual(['cd', 'ci']);
    be({ '/vms/100': { 'VM.Config.Disk': 1 } });
    addDevice('lxc', 'pve1', 100, {});
    expect(await ids('kind')).toEqual(['mp']); // devices of the node are for root@pam
    be(null);
    addDevice('lxc', 'pve1', 100, {});
    expect(await ids('kind')).toEqual(['mp', 'net', 'dev']);
  });
  it("offers the node's own drive only with Sys.Console, or when it is the one in use", async () => {
    const g = { vmid: 100, node: 'pve1', type: 'qemu', name: 'a' } as any;
    be({ '/vms/100': USER });
    editCd(g, { ide2: 'none,media=cdrom' }, 'ide2');
    expect(await ids('iso')).toEqual(['none']);
    editCd(g, { ide2: 'cdrom,media=cdrom' }, 'ide2');
    expect(await ids('iso')).toContain('cdrom');
    be(null);
    editCd(g, { ide2: 'none,media=cdrom' }, 'ide2');
    expect(await ids('iso')).toEqual(['none', 'cdrom']);
  });
});

describe("what Proxmox leaves out of a storage's contents", () => {
  it('hides disks and backups from an auditor', () => {
    be({ '/': { 'Datastore.Audit': 1, 'VM.Audit': 1, 'Sys.Audit': 1 } });
    expect(disksHidden('evpool')).toBe('You need VM.Config.Disk on all guests.');
    expect(backupsHidden(100)).toBe('You need Datastore.AllocateSpace on all storage.');
  });
  it('shows them with the rights it checks, or with Datastore.Allocate', () => {
    be({ '/': { 'Datastore.Audit': 1, 'Datastore.AllocateSpace': 1, 'VM.Config.Disk': 1 }, '/vms/100': { 'VM.Backup': 1 } });
    expect(disksHidden('evpool')).toBe('');
    expect(backupsHidden(100)).toBe('');
    expect(backupsHidden(101)).toBe('You need VM.Backup on guest 101.');
    be({ '/storage': { 'Datastore.Allocate': 1 } });
    expect(disksHidden('evpool') + backupsHidden()).toBe('');
  });
  it("doesn't say a guest was never backed up when that isn't known", () => {
    const f = { running: false, critical: false, protection: false, ha: false, snapshots: 0, lastBackup: null, busy: [] };
    expect(JSON.stringify(guestDialog('destroy', 'VM', 'a', { ...f, unseen: true }))).toContain('No backup that you can see');
    expect(JSON.stringify(guestDialog('destroy', 'VM', 'a', f))).toContain('Never backed up');
  });
});

describe('the backups asked about before destroying', () => {
  it("only asks storages meant for the guest's node, and names one that can't be reached", async () => {
    answers['/nodes/pve1/storage?content=backup&enabled=1'] = [{ storage: 'local', active: 1 }, { storage: 'nas', active: 0 }];
    answers['/nodes/pve1/storage/local/content?content=backup&vmid=100'] = [];
    const f = await guestFacts('lxc', 'pve1', 100);
    expect(f).toMatchObject({ lastBackup: null, unread: false, off: ['nas'] });
    expect(JSON.stringify(guestDialog('destroy', 'container', 'a', f))).toContain("No backup found, but nas can't be reached");
    answers['/nodes/pve1/storage/local/content?content=backup&vmid=100'] = [{ ctime: 5 }, { ctime: 9 }];
    expect((await guestFacts('lxc', 'pve1', 100)).lastBackup).toBe(9);
  });
});

describe('installing a community script', () => {
  const open = () => { accept(); installForm({ sha: 'a', core: 'b', scripts: [], at: 0 } as never, { kind: 'ct', slug: 'x', name: 'X', path: 'ct/x.sh', cats: [] } as never, parseScript('var_cpu="${var_cpu:-1}"', 'x'), 'pve1'); };
  const needed = (k: string) => form.spec!.fields.find((f) => f.k === k)!.req;
  it('leaves to the script what the user sees no choices for, and says why', async () => {
    be({ '/storage/evpool': { 'Datastore.AllocateSpace': 1 }, '/nodes/pve1': { 'SDN.Use': 1, 'Sys.Console': 1 } });
    answers['/nodes/pve1/storage?content=rootdir&enabled=1'] = [{ storage: 'evpool', active: 1 }];
    answers['/nodes/pve1/network?type=any_bridge'] = [];
    open();
    expect(await ids('storage', { node: 'pve1' })).toEqual(['evpool']);
    expect((await choices('templates', { node: 'pve1' }))[0]).toEqual(['', expect.stringMatching(/^as the script decides \(You need Datastore/)]);
    expect((await choices('bridge', { node: 'pve1' }))[0]).toEqual(['', expect.stringMatching(/^as the script decides \(You need SDN\.Use/)]);
    expect(['templates', 'bridge'].map(needed)).toEqual([false, false]);
  });
  it('still needs them from someone who sees everything', async () => {
    open();
    expect(await ids('templates', { node: 'pve1' })).toEqual([]);
    expect(['storage', 'templates', 'bridge'].map(needed)).toEqual([true, true, true]);
  });
});
