// The cluster's SDN configuration, shared by the SDN pages and the card that
// lists what is waiting to be applied.
import { live } from './guest.svelte';
import { loadAll } from './sdnforms';
import { changesOf, type Lists } from './sdn';

const empty: Lists = { zones: [], vnets: [], subnets: [], controllers: [], fabrics: [], fabricNodes: [], routeMaps: [], prefixLists: [] };
export const sdn = $state({ loaded: false, failed: false, applying: false, lists: empty });
export const changes = () => changesOf(sdn.lists);

async function load() {
  const l = await loadAll();
  sdn.failed = !l;
  if (l) { sdn.lists = l; sdn.loaded = true; }
}
/** Keep it up to date while a page shows it. */
export const watchSdn = () => live(load);
