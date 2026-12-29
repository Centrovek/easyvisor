// What a container filesystem check can do, and what its log means. No API calls here.
import type { Opt } from './form.svelte';
import { kv } from './guest.svelte';

/** The container's disks that fsck can check: not folders mounted from the node, and not ZFS, Btrfs or folder volumes ("subvol"), which have no filesystem of their own. */
export function fsckDisks(cfg: Record<string, unknown>): Opt[] {
  return Object.keys(cfg).filter((k) => k === 'rootfs' || /^mp\d+$/.test(k))
    .sort((a, b) => (a === 'rootfs' ? -1 : b === 'rootfs' ? 1 : Number(a.slice(2)) - Number(b.slice(2))))
    .map((k): [string, Record<string, string>] => [k, kv(cfg[k])])
    .filter(([, m]) => /^[^/][^:]*:/.test(m._ ?? '') && !/[:/]subvol-/.test(m._))
    .map(([k, m]) => [k, `${k === 'rootfs' ? '/' : m.mp ?? k} (${k}, ${m._})`]);
}

export const fsckCommand = (vmid: number | string, disk: string, force: boolean) => `pct fsck ${vmid} --device ${disk}${force ? ' --force 1' : ''}`;

export type FsckResult = { title: string; body: string; bad?: boolean };
/** Read the result out of the task's log. fsck's exit code is a sum: 1 and 2 repaired, 4 errors left, 8 and up it couldn't do its work. */
export function fsckResult(lines: string[], ok: boolean): FsckResult {
  const text = lines.join('\n');
  const code = Number(/exit code (\d+)/.exec(lines.filter((l) => /command '\S*fsck .*failed: exit code \d+/.test(l)).at(-1) ?? '')?.[1] ?? (ok ? 0 : NaN));
  if (code === 0) return /: clean, /.test(text)
    ? { title: 'The filesystem is clean', body: 'It was last closed properly, so there was nothing to repair.' }
    : { title: 'The check found no errors', body: 'The whole filesystem was checked.' };
  if (code < 4) return { title: 'The filesystem had errors, and they are repaired', body: 'You can start the container again. Files that were damaged may be in its lost+found folder.' };
  if (code < 8) return { bad: true, title: 'Some errors are left', body: "fsck repaired what it safely could. The rest needs decisions that can lose data, so make a copy or restore a backup before repairing it by hand on the node." };
  if (/unable to run fsck for/.test(text)) return { bad: true, title: "This disk can't be checked", body: 'fsck only works on disks that hold a filesystem of their own. This one is a folder or a ZFS or Btrfs volume, which its storage checks instead.' };
  if (/on active container|is running/.test(text)) return { bad: true, title: 'The container is running', body: 'Shut it down first. A filesystem can only be checked while nothing uses it.' };
  return { bad: true, title: "The check didn't finish", body: lines.filter((l) => l.trim()).at(-1) ?? 'The task gave no reason.' };
}
