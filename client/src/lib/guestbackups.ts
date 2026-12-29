// Finding the backups of one guest, for its pages and for the questions before an action.
import { kept, opt } from './api';
import { unread } from './rights.svelte';

/** The backups of a guest across every backup storage, newest first. `missed`: something couldn't be read, so there may be more; `off`: storages that can't be reached now, so the same. */
export async function backupsOf(node: string, vmid: number, /** `opt` before an action, which must not go by an older answer */ read: typeof opt = kept) {
  // only those meant for this node; one that can't be reached now is left out too, but may hold more
  const list = `/nodes/${node}/storage?content=backup&enabled=1`;
  const all = (await read<any[]>(list)) ?? [];
  const stor = all.filter((x) => x.active);
  const found = await Promise.all(stor.map(async (s) =>
    ((await read<any[]>(`/nodes/${node}/storage/${s.storage}/content?content=backup&vmid=${vmid}`)) ?? []).map((f) => ({ ...f, storage: s.storage }))));
  return Object.assign(found.flat().sort((a, b) => b.ctime - a.ctime), { off: all.filter((x) => !x.active).map((x): string => x.storage), missed: [list, ...stor.map((s) => `/nodes/${node}/storage/${s.storage}/content`)].some(unread) });
}
