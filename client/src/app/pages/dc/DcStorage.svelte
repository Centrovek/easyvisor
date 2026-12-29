<script lang="ts">
  // Shared storage: where there is room for what, what needs a look, and each
  // storage with its kind, space and the nodes that reach it. Storage of one
  // node is on that node's Storage page.
  import { Page, ListTile, StatsTile, type Cell } from '../../tiles';
  import { away, isShared, troubles, type Trouble } from '../../../lib/storageview';
  import { nodeLinks, promisedCell, roomItems, storesOn, troubleCell } from '../../storagecells';
  import { storeCols, type StoreRow } from '../../columns';
  import { said } from '../../../lib/lang';
  import { freeOf, watchFree } from '../../../lib/storagefree.svelte';
  import { disksHidden, need, unread } from '../../../lib/rights.svelte';
  import { newStorage } from '../../../lib/storagewizard.svelte';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { cluster, nodes, refresh } from '../../../lib/cluster.svelte';
  import { anyNode } from './common';

  let cfgs = $state<any[] | null>(null);
  let promised = $state<Record<string, number>>({});
  const shared = $derived((cfgs ?? []).filter(isShared).sort((a, b) => a.storage.localeCompare(b.storage)));
  const per = (s: string) => cluster.resources.filter((r) => r.type === 'storage' && r.storage === s).sort((a, b) => String(a.node).localeCompare(String(b.node)));

  async function load() {
    if (!cluster.loaded) await refresh(); // which nodes there are isn't known yet when the page is opened directly
    const c = await kept<any[]>('/storage');
    if (!c) return;
    cfgs = c;
    const n = anyNode();
    const p: Record<string, number> = {};
    if (n) await Promise.all(c.filter((x) => isShared(x) && x.type === 'rbd' && !x.disable).map(async (x) => {
      p[x.storage] = ((await kept<any[]>(`/nodes/${n}/storage/${x.storage}/content`)) ?? []).filter((i) => i.content === 'images' || i.content === 'rootdir').reduce((a, i) => a + (i.size || 0), 0);
    }));
    promised = p;
  }
  $effect(() => live(load));
  const up = (c: any) => per(c.storage).find((r) => r.status === 'available');
  const hidden = (c: any) => c.type === 'rbd' && disksHidden(c.storage);
  const wrong = (c: any): Trouble[] => {
    if (c.disable) return [];
    const l = per(c.storage), a = up(c);
    return troubles({ used: a?.disk ?? 0, total: a?.maxdisk ?? 0, promised: hidden(c) ? 0 : promised[c.storage], lost: away(l, nodes()), reach: l.filter((r) => r.status === 'available').length });
  };
  const look = $derived(shared.flatMap((c) => wrong(c).map((t) => ({ c, t }))).sort((a, b) => Number(b.t.sev === 'b') - Number(a.t.sev === 'b')));
  const rows = $derived(cluster.resources.filter((r) => r.type === 'storage' && shared.some((c) => c.storage === r.storage && !c.disable)));
  const stores = $derived(storesOn(rows));
  watchFree(() => rows);

  const asStore = (c: any): StoreRow => { const a = up(c); return { storage: c.storage, type: c.type, content: c.content, used: a?.disk, total: a?.maxdisk, free: a && freeOf(a), up: !!a, off: !!c.disable, promised: promised[c.storage] }; };
  function provisioned(c: any): Cell {
    if (c.type !== 'rbd') return { text: 'n/a', tone: 'mute', title: 'Known only for storage that is used as it fills' };
    const why = hidden(c);
    if (promised[c.storage] && !why) return promisedCell(promised[c.storage], up(c)?.maxdisk ?? 0);
    return { small: why ? 'no access' : unread(`/nodes/${anyNode()}/storage/${c.storage}/content`) ? "couldn't be read" : 'nothing yet', title: why || undefined };
  }
  function reached(c: any): Cell {
    if (c.disable) return { text: 'turned off', tone: 'mute' };
    const l = per(c.storage), lost = l.filter((r) => r.status !== 'available');
    if (!l.length) return { text: 'unknown', tone: 'mute' };
    if (!lost.length) return { dot: '', text: l.length === 1 ? 'the only node it is for' : c.nodes ? `the ${l.length} nodes it is for` : `all ${l.length} nodes` };
    return l.map((r) => ({ dot: r.status === 'available' ? '' as const : 'b' as const, text: r.node, title: `${r.node}: ${said(r.status)}` }));
  }
</script>

<Page title="Storage" sub={['Storage that several nodes share. For the storage of one node, see', nodeLinks(), '.']}
  buttons={[{ label: '+ Add storage', run: () => newStorage(), no: need('Datastore.Allocate', '/storage'), look: 'main' }]}>
  {#if look.length}
    <ListTile title="Needs a look" rows={look} key={({ c, t }) => c.storage + t.is} sort="given" search={0} pick={false} link={({ c }) => `storage/${c.storage}`} cols={[
      { label: 'Storage', get: ({ c, t }) => ({ dot: t.sev, text: c.storage, strong: true }) },
      { label: 'What', get: ({ t }) => troubleCell(t) },
    ]} />
  {/if}
  {#if shared.length}<StatsTile title="Where there is room" items={roomItems(stores, 'No shared storage takes these')} />{/if}
  <ListTile title="Shared storage" pin={{ k: 'storage', stores: shared.map((c) => c.storage) }} what="the storage" path="/storage" rows={cfgs && shared} key={(c) => c.storage} onRow={'storage/{storage}'} off={(c) => !!c.disable} cols={storeCols(asStore, 'name', 'kind', 'space', 'holds', ['promised', { get: provisioned }], { label: 'Reached by', get: reached, card: 'body' })} empty={{ title: `No shared storage${need('Datastore.Audit', '/storage') ? ' that you can see' : ''}`, text: need('Datastore.Audit', '/storage') ? 'You only see storage you have a right to.' : 'Every storage here belongs to one node. Shared storage (Ceph, a network share, Proxmox Backup Server) lets guests move between nodes without copying their disks.' }} />
</Page>
