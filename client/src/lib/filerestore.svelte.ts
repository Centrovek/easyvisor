// Look inside a backup on Proxmox Backup Server and download single files, as
// the stock "File Restore" does. For a VM the node first starts a small helper
// VM that reads the disks, which can take longer than one request: Proxmox then
// answers 503 and the same request works a little later.
import { ApiError, get } from './api';
import type { Backup } from './backups';

/** An entry in a backup. `filepath` is base64 and is passed back as it came. */
export type Entry = { filepath: string; text: string; type: string; leaf?: boolean | number; size?: number; mtime?: number };

export const restoring = $state<{ open: Backup | null }>({ open: null });
export const openFiles = (b: Backup) => { restoring.open = b; };
export const closeFiles = () => { restoring.open = null; };

/** Only backups of guests on Proxmox Backup Server can be opened. */
export const hasFiles = (b: Pick<Backup, 'format'>) => b.format === 'pbs-vm' || b.format === 'pbs-ct';

const api = (b: Backup, what: 'list' | 'download', filepath: string) =>
  `/nodes/${b.node}/storage/${encodeURIComponent(b.storage)}/file-restore/${what}?volume=${encodeURIComponent(b.volid)}&filepath=${encodeURIComponent(filepath)}`;

/** Folders first, then by name. */
export const sortEntries = (l: Entry[]) => [...l].sort((a, z) => Number(!!a.leaf) - Number(!!z.leaf) || a.text.localeCompare(z.text, undefined, { numeric: true }));

/** What is in one folder ("/" for the top). Tries again while the helper VM starts; `stop` ends that. */
export async function listFiles(b: Backup, filepath: string, waiting: () => void, stop: () => boolean, pause = 2000): Promise<Entry[]> {
  for (let i = 0; ; i++) {
    try { return sortEntries(await get<Entry[]>(api(b, 'list', filepath))); }
    catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.status !== 503 || i >= 10 || stop()) throw new ApiError(e.status, e.message.replace(/^\/\S+: \d+ ?/, '') || `Failed (${e.status}).`);
      waiting();
      await new Promise((r) => setTimeout(r, pause));
    }
  }
}

/** Files, hard links and folders can be downloaded; not disks, partitions, links or devices. */
export const canDownload = (e: Pick<Entry, 'type'>) => ['f', 'h', 'd'].includes(e.type);

/** Where the browser downloads an entry, and the name to save it as. Folders come as .zip, or as .tar.zst, which keeps owners and permissions. */
export function downloadOf(b: Backup, e: Entry, tar = false): { href: string; name: string } {
  const dir = e.type === 'd';
  return { href: '/api2/json' + api(b, 'download', e.filepath) + (dir && tar ? '&tar=1' : ''), name: e.text + (dir ? (tar ? '.tar.zst' : '.zip') : '') };
}

export const KINDS: Record<string, string> = { d: 'Folder', f: 'File', h: 'File', l: 'Link', v: 'Disk or volume', b: 'Block device', c: 'Device', p: 'Pipe', s: 'Socket' };
