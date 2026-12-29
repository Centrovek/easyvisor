// Deleting ISOs, container templates, OVA files and disk images from a storage. (Backups
// have their own rules in backups.ts; guest disks are deleted with their guest
// or from its Hardware page.)
import { opt } from './api';
import { ask, type Fact } from './confirm.svelte';
import { allGuests } from './cluster.svelte';
import { removeVolume } from './backups';

/** One file as a storage's content list gives it, plus where it was read. */
export type StoredFile = { volid: string; storage: string; node: string; content: string; format?: string };

/** Storage types that keep files in folders and can take OVA files and disk images. */
export const FILE_STORAGE = ['dir', 'nfs', 'cifs', 'btrfs', 'cephfs'];

/** A whole VM in a file. Single disk images are in diskimages.ts. */
export const isOva = (f: Pick<StoredFile, 'volid' | 'content'>) => f.content === 'import' && /\.ov[af]$/.test(f.volid);
/** A VM on an ESXi host that was added as a storage. It can be imported, but not deleted from here. */
export const isEsxiVm = (f: Pick<StoredFile, 'volid' | 'content'>) => f.content === 'import' && /\.vmx$/.test(f.volid);
/** Whether the contents list shows actions for this file. */
export const hasActs = (f: Pick<StoredFile, 'content'>) => ['iso', 'vztmpl', 'import'].includes(f.content);

/** Whether a VM's settings have this ISO in one of its drives. */
export const usesIso = (cfg: Record<string, unknown>, volid: string) => Object.entries(cfg).some(([k, v]) => /^(ide|sata|scsi)\d+$/.test(k) && String(v).replace(/^file=/, '').split(',')[0] === volid);

/** What the dialog warns about, from the VMs that have the ISO and those that couldn't be read. */
export function isoFacts(used: string[], unread: string[]): Fact[] {
  const facts: Fact[] = [];
  if (used.length) facts.push({ k: 'w', t: `In the CD drive of ${used.join(', ')}. ${used.length === 1 ? "It won't" : "They won't"} start again until it is taken out of the drive` });
  if (unread.length) facts.push({ k: 'w', t: `Couldn't check whether ${unread.join(', ')} ${unread.length === 1 ? 'uses' : 'use'} it` });
  return facts;
}

const WHAT: Record<string, string> = { iso: 'ISO', vztmpl: 'container template', import: 'import file' };
const LEFT: Record<string, string> = { iso: '', vztmpl: ' Containers made from it are not affected.', import: ' VMs made from it are not affected.' };

/** Delete a file after asking. `shared`: every node sees the same file, so any VM could be using it. */
export async function deleteFile(f: StoredFile, shared: boolean): Promise<void> {
  const name = f.volid.split('/').pop()!;
  let facts: Fact[] = [];
  if (f.content === 'iso') {
    const vms = allGuests().filter((g) => g.type === 'qemu' && (shared || g.node === f.node));
    const cfgs = await Promise.all(vms.map((g) => opt<Record<string, unknown>>(`/nodes/${g.node}/qemu/${g.vmid}/config`)));
    const names = (keep: (c: Record<string, unknown> | null) => boolean) => vms.filter((_, i) => keep(cfgs[i])).map((g) => g.name ?? String(g.vmid));
    facts = isoFacts(names((c) => !!c && usesIso(c, f.volid)), names((c) => !c));
  }
  const ok = await ask({
    level: 'quick', danger: true, ok: 'Delete', title: `Delete ${name}?`, facts,
    body: `Removes this ${WHAT[f.content] ?? 'file'} from ${f.storage}${shared ? '' : ` on ${f.node}`}.${LEFT[f.content] ?? ''} This can't be undone.`,
  });
  if (ok) await removeVolume(f, name);
}
