// What can be done with a backup or another file in a list: its main action as
// a link, the rest as the row's small buttons.
import { need, needNew, needSome } from '../lib/rights.svelte';
import { restoreBackup, protectBackup, deleteBackup, editNotes, type Backup } from '../lib/backups';
import { hasFiles, openFiles } from '../lib/filerestore.svelte';
import { deleteFile, isEsxiVm, isOva, type StoredFile } from '../lib/files';
import { importGuest } from '../lib/guestimport';
import { isImage } from '../lib/diskimages';
import { createVm, imageToVm } from '../lib/creators';
import type { Act, Cell, Extra, Many } from './tiles';

export const restoreLink = (b: Backup, prefer: 'over' | 'new', done: () => unknown): Cell => ({ text: 'Restore…', run: async () => { await restoreBackup(b, prefer, done); done(); }, no: needNew() && needSome('VM.Backup') });
export function backupActs(b: Backup, done: () => unknown): Act {
  const own = need('Datastore.Allocate', `/storage/${b.storage}`);
  return {
    label: b.volid, no: '', edit: () => editNotes(b, done), editTitle: 'Edit notes',
    extra: [
      ...(hasFiles(b) ? [['🗁', 'Look inside and download single files', () => openFiles(b)] as Extra] : []),
      [b.protected ? '🔓' : '🔒', b.protected ? 'Unprotect: let it be deleted again' : "Protect: it can't be deleted, by hand or by a schedule's clean-up", async () => { await protectBackup(b); done(); }],
    ],
    // on a backup's own guest, or whole storages
    del: async () => { await deleteBackup(b); done(); },
    noDel: b.protected ? 'Protected: unprotect it first' : own && (need('Datastore.AllocateSpace', `/storage/${b.storage}`) || need('VM.Backup', `/vms/${b.vmid}`)),
  };
}

/** Protecting several ticked backups. `of` gives a row's backup, or nothing for another kind of file. */
export const backupMany = <R>(of: (r: R) => Backup | false, done: () => unknown): Many<R>[] => [true, false].map((on) => ({
  label: on ? 'Protect' : 'Unprotect',
  fits: (r: R) => { const b = of(r); return !!b && !!b.protected !== on; },
  no: (r: R) => { const b = of(r); return b ? backupActs(b, done).no ?? '' : ''; },
  run: async (r: R) => { const b = of(r); if (b) { await protectBackup(b); done(); } },
}));

/** Making VMs from an OVA file, a disk image or a VM on an ESXi host. */
export function fileLinks(f: StoredFile, nodes: string[], done: () => unknown): Cell {
  if (isOva(f)) return { text: 'Create VM…', run: () => importGuest(f, nodes, done), no: needNew() };
  if (isEsxiVm(f)) return { text: 'Import…', run: () => importGuest(f, nodes, done), no: needNew() };
  if (f.content === 'import' && isImage(f.volid)) return [{ text: 'Create VM…', run: () => createVm(f.node, { volid: f.volid, nodes, done }), no: needNew() }, '·', { text: 'Add to a VM…', run: () => imageToVm({ volid: f.volid, nodes, done }), no: needSome('VM.Config.Disk') }];
  return null;
}
export const fileActs = (f: StoredFile, shared: boolean, done: () => unknown): Act | null =>
  isEsxiVm(f) ? null : { label: f.volid, no: need('Datastore.Allocate', `/storage/${f.storage}`), del: async () => { await deleteFile(f, shared); done(); } };
