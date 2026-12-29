// The backup modes and what they do to a guest. Apart from backups.ts so that
// forms can use them without everything a restore needs.
import { opt } from './api';
import type { Opt } from './form.svelte';
import type { Kind } from './guest.svelte';

export const BACKUP_MODES: Opt[] = [['snapshot', 'Snapshot (keeps running)'], ['suspend', 'Suspend (paused for part of it)'], ['stop', 'Stop (most consistent)']];

export const COMPRESSIONS: Opt[] = [['zstd', 'Zstandard (fast and small)'], ['lzo', 'LZO (fastest)'], ['gzip', 'gzip (slow, opens anywhere)'], ['0', 'none']];

/** What a backup mode does to a running guest, in words. */
export function modeEffect(mode: string, kind: Kind): string {
  if (mode === 'stop') return kind === 'vm' ? 'The VM shuts down, and starts again as soon as the backup has begun.' : 'The container is stopped until the backup is finished, then started again.';
  if (mode === 'suspend') return kind === 'vm' ? 'The VM is paused while the backup starts. Snapshot mode does the same with less downtime.' : 'The container keeps running during a first copy, then is paused while the changes since are copied.';
  return 'The guest keeps running.';
}

/** The API parameters for one backup made by hand. `remove: 0`, or Proxmox also deletes older backups by the storage's
 *  keep rules. That alone is refused once the storage holds as many as its rules keep; `keep-all` lifts that for this
 *  backup, but only people who may change the storage (`canExceed`) can send it. */
export const backupNowParams = (vmid: number | string, storage: string, mode: string, canExceed: boolean, compress = 'zstd'): Record<string, string | number> =>
  ({ vmid, storage, mode, compress, remove: 0, ...(canExceed ? { 'prune-backups': 'keep-all=1' } : {}), 'notes-template': '{{guestname}} (manual)' });

/** Whether the signed-in user may set keep rules on this storage. */
export async function mayExceed(storage: string): Promise<boolean> {
  const path = `/storage/${storage}`;
  const p = await opt<Record<string, Record<string, unknown>>>(`/access/permissions?path=${encodeURIComponent(path)}`);
  return !!p?.[path] && 'Datastore.Allocate' in p[path];
}

/** Why a backup failed, from its log; the task itself only ends in "job errors". */
export function whyFailed(lines: string[], status: string): string {
  const errs = lines.filter((l) => l.startsWith('ERROR: ')).map((l) => l.slice(7).trim());
  const why = errs.find((l) => /^Backup of (VM|CT) \d+ failed/.test(l)) ?? errs[0];
  return why ? why.replace(/^Backup of (VM|CT) \d+ failed - /, '') : status;
}
