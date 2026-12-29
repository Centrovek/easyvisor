<script lang="ts">
  // Everything a node can put things on: where there is room, its own storage
  // with how much thin storage has promised, the space on it that no storage
  // uses, and the shared storage it reaches.
  import { ListTile, Page, StatsTile, joined, type Cell } from '../../tiles';
  import { storeCols, type StoreRow } from '../../columns';
  import { denied, disksHidden, need } from '../../../lib/rights.svelte';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { decimal, size } from '../../../lib/format';
  import { readDisks } from '../../../lib/diskforms';
  import { useSpare } from '../../../lib/storageforms';
  import { newStorage } from '../../../lib/storagewizard.svelte';
  import { isShared, spareSpace, type Spare } from '../../../lib/storageview';
  import { addImport, addIso, addTemplate, takes } from '../../../lib/downloads';
  import { roomItems } from '../../storagecells';

  let { node }: { node: string } = $props();
  type Card = { s: any; c: any; promised: number; meta: number | null };
  let cards = $state<Card[] | null>(null);
  let all = $state<any[] | null>(null);
  let found = $state<Spare[]>([]);

  async function load() {
    const [stor, cfgs, thin] = await Promise.all([kept<any[]>(`/nodes/${node}/storage`), kept<any[]>('/storage'), kept<any[]>(`/nodes/${node}/disks/lvmthin`)]);
    if (!stor) { if (denied(`/nodes/${node}/storage`)) { cards = []; all = []; } return; }
    const cfg = Object.fromEntries((cfgs ?? []).map((x) => [x.storage, x]));
    all = stor.filter((x) => x.enabled !== 0).sort((a, b) => a.storage.localeCompare(b.storage));
    // turned off, so it can be found and turned on again
    const off = (cfgs ?? []).filter((c) => c.disable && !isShared(c) && (!c.nodes || String(c.nodes).split(',').includes(node))).map((c) => ({ storage: c.storage, type: c.type, content: c.content, off: true }));
    cards = await Promise.all([...all.filter((x) => !x.shared), ...off].map(async (s) => {
      const c = cfg[s.storage] ?? {};
      let promised = 0;
      if (s.active && ['lvmthin', 'zfspool'].includes(s.type)) promised = ((await kept<any[]>(`/nodes/${node}/storage/${s.storage}/content`)) ?? []).filter((i) => i.content === 'images' || i.content === 'rootdir').reduce((a, i) => a + (i.size || 0), 0);
      const tp = s.type === 'lvmthin' ? (thin ?? []).find((t) => t.lv === c.thinpool && t.vg === c.vgname) : null;
      return { s, c, promised, meta: tp?.metadata_size ? (tp.metadata_used / tp.metadata_size) * 100 : null };
    }));
  }
  $effect(() => live(load));

  // Space that no storage uses. Only for who sees every storage: one left out would make its space look unused.
  // The rights can arrive after the first load, so what was found is also held back here.
  const blind = $derived(!!(need('Datastore.Audit', '/storage') || need('Sys.Audit', `/nodes/${node}`)));
  const spare = $derived(blind ? [] : found);
  async function loadSpare() {
    if (blind) return;
    const [{ disks, stacks }, cfgs] = await Promise.all([readDisks(node), kept<any[]>('/storage')]);
    if (disks && cfgs) found = spareSpace(disks, stacks, cfgs, node);
  }
  $effect(() => live(loadSpare, 60000));

  const shared = $derived((all ?? []).filter((x) => x.shared));
  const stores = $derived((all ?? []).map((s) => ({ storage: s.storage, type: s.type, content: s.content ?? '', used: s.used ?? 0, total: s.total ?? 0, free: s.avail ?? 0, up: !!s.active })));

  // space that was looked at and left as it is, kept in the browser
  const KEY = 'ev_spare_left';
  const read = (): string[] => { try { const l = JSON.parse(localStorage[KEY] ?? '[]'); return Array.isArray(l) ? l : []; } catch { return []; } };
  let left = $state(read());
  let showLeft = $state(false);
  const id = (s: Spare) => `${node} ${s.key}`;
  const isLeft = (s: Spare) => left.includes(id(s));
  function leave(s: Spare, on: boolean) {
    left = on ? [...read(), id(s)] : read().filter((x) => x !== id(s));
    try { localStorage[KEY] = JSON.stringify(left); } catch {}
  }
  const nLeft = $derived(spare.filter(isLeft).length);
  const WHAT: Record<Spare['what'], string> = { disk: 'Empty disk', thin: 'LVM-thin pool', zfs: 'ZFS pool', vg: 'Volume group', folder: 'Mounted disk' };
  const again = () => { load(); loadSpare(); };
  /** The disk whose form is on its way: the node reads its disks first, which takes a moment. */
  let setting = $state('');
  async function setUp(s: Spare) { setting = s.key; try { await useSpare(node, s, again); } finally { setting = ''; } }
  const noAdd = $derived(need('Datastore.Allocate', '/storage'));
  const noDisk = $derived(need('Sys.Modify', '/'));

  const asStore = (s: any, promised = 0): StoreRow => ({ storage: s.storage, type: s.type, content: s.content, used: s.used, total: s.total, free: s.avail, up: !!s.active, off: !!s.off, promised: !disksHidden(s.storage) && promised });
  /** What can be put on a storage from here. */
  function adds(s: any): Cell {
    const to = { storage: s.storage, nodes: [node], done: load }, no = need('Datastore.AllocateTemplate', `/storage/${s.storage}`);
    const l = !s.active ? [] : [takes(s.content, 'iso') && { text: 'ISO', run: () => addIso(to), no }, takes(s.content, 'vztmpl') && { text: 'Template', run: () => addTemplate(to), no }, takes(s.content, 'import') && { text: 'OVA or disk image', run: () => addImport(to), no }].filter((x) => !!x);
    return joined(l);
  }
</script>

<Page title="Storage" {node} buttons={[{ label: '+ Add storage', run: () => newStorage(node), no: noAdd, look: 'main' }]}
  sub={['What this node can put guests, backups and files on. Its physical disks are under', { text: 'Disks', to: `node/${node}/disks` }, '.']}>
  {#if all?.length}<StatsTile title="Where there is room" items={roomItems(stores, 'No storage here takes these')} />{/if}
  <ListTile title="Only on this node" rows={cards} key={(c) => c.s.storage} link={(c) => `storage/${c.s.storage}`} off={(c) => !!c.s.off} what="this node's storage" path={`/nodes/${node}/storage`} cols={storeCols((c: Card) => asStore(c.s, c.promised), 'name', 'kind', 'space', 'holds', 'promised',
    { label: 'Add', get: ({ s }) => adds(s), card: 'body' },
    { label: 'Path', get: ({ c }) => c.path ?? c.pool ?? (c.thinpool ? `${c.vgname}/${c.thinpool}` : c.vgname), mono: true, adv: true },
    { label: 'Metadata used', get: ({ meta }) => meta !== null && `${decimal(meta, 1, 1)}%`, adv: true })} empty={{ title: need('Datastore.Audit', '/storage') ? 'No local storage that you can see' : 'No local storage' }} />
  {#if spare.length > nLeft || showLeft}
    <ListTile title="Not used by any storage" rows={spare.filter((s) => showLeft || !isLeft(s))} key={(s) => s.key} sort="given" pick={false} search={0} off={isLeft} cols={[
      { label: 'What', get: (s) => [WHAT[s.what], { text: s.name, strong: true }, s.what === 'thin' && { small: `in ${s.of}` }, s.what === 'disk' && s.of && { small: s.of }] },
      { label: 'Free', get: (s) => !!s.free && size(s.free) },
      { label: 'Use it', get: (s) => [s.what === 'disk' ? (setting === s.key ? { text: 'Reading the disks…', tone: 'mute' } : { text: 'Set up…', run: () => setUp(s), no: noDisk }) : { text: 'Add as storage…', run: () => useSpare(node, s, again), no: noAdd }, '·', isLeft(s) ? { text: 'Point it out again', run: () => leave(s, false) } : { text: 'Leave it', run: () => leave(s, true), title: "It isn't pointed out any more in this browser" }] },
    ]} foot={[!!nLeft && !showLeft && { text: `Show ${nLeft} left as ${nLeft === 1 ? 'it is' : 'they are'}`, run: () => (showLeft = true) }]} />
  {/if}
  {#if shared.length || (all && !need('Datastore.Audit', '/storage'))}
    <ListTile title="Shared with other nodes" rows={all && shared} key={(s) => s.storage} link={(s) => `storage/${s.storage}`} pick={false} cols={storeCols((s: any) => asStore(s), 'name', 'kind', 'space', 'holds')} empty={{ title: 'None', text: ['Shared storage is added under', { text: 'Datacenter → Storage', to: 'storage' }, '.'] }}
      foot={[spare.length > 0 && spare.length === nLeft && !showLeft && { text: `Show ${nLeft} unused ${nLeft === 1 ? 'disk or pool' : 'disks and pools'} that you left as ${nLeft === 1 ? 'it is' : 'they are'}`, run: () => (showLeft = true) }]} />
  {/if}
</Page>
