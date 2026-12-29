// How much can still be written to a storage. The cluster's list says only how
// big a storage is and how much is used, and a file system keeps some space
// back for itself, so what is left is less than the difference. The nodes know
// it; what they keep back hardly changes, so they are asked rarely.
import { kept } from './api';
import { live } from './guest.svelte';
import { keptBack, storeKey, whoToAsk } from './storageview';

type Row = Record<string, any>;
let back = $state.raw<Record<string, number>>({});

/** Free space of a storage in the cluster's list. */
export const freeOf = (r: Row | null | undefined): number => (r ? Math.max(0, (r.maxdisk ?? 0) - (r.disk ?? 0) - (back[storeKey(r)] ?? 0)) : 0);

/** Call it once in a page that uses `freeOf`, with the storages it shows. */
export function watchFree(rows: () => Row[]) {
  const ask = $derived(whoToAsk(rows()).join(','));
  $effect(() => {
    const on = ask ? ask.split(',') : [];
    if (!on.length) return;
    return live(async () => {
      const lists = await Promise.all(on.map((n) => kept<Row[]>(`/nodes/${n}/storage`)));
      back = { ...back, ...Object.assign({}, ...lists.map((l, i) => keptBack(l ?? [], on[i]))) };
    }, 60000);
  });
}
