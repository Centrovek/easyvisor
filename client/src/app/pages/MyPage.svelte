<script lang="ts">
  // A page someone made themselves (lib/mypages.svelte.ts): its tiles, and
  // arranging them. Every change is kept at once; Undo goes back step by step.
  import { NoticeTile, Page } from '../tiles';
  import { cluster } from '../../lib/cluster.svelte';
  import { Overview } from '../../lib/overview.svelte';
  import { watchFree } from '../../lib/storagefree.svelte';
  import { follow } from '../../lib/livefeed.svelte';
  import { addTile, change, mine, myPage, type MyTile } from '../../lib/mypages.svelte';
  import { deletePage, pageSettings, tileSettings } from '../../lib/mypageforms';
  import { isLive, OWN, ownTiles } from '../widgets';
  import Arrange from '../Arrange.svelte';
  import Library from '../Library.svelte';
  import LiveControls from '../LiveControls.svelte';
  import Widget from '../Widget.svelte';

  let { id }: { id: string } = $props();
  const page = $derived(myPage(id));
  const o = new Overview();
  watchFree(() => o.storage);
  $effect(() => o.start());
  const tiles = $derived(page?.tiles.filter((t) => ownTiles[t.k]) ?? []);
  const backups = $derived(tiles.some((t) => t.k === 'backups' || t.k === 'gstatus' || t.cols?.includes('backup')));
  $effect(() => { if (backups) return o.startBackups(); });
  // the graphs follow the figures themselves; lists with traffic need them too
  const traffic = $derived(tiles.some((t) => t.k === 'top' || t.cols?.some((c) => c === 'net' || c === 'io')));
  $effect(() => { if (traffic) return follow(); });
  const firstLive = $derived(tiles.find((t) => isLive(t.k))?.id);

  // svelte-ignore state_referenced_locally
  let editing = $state(!!page && !page.tiles.length);
  let lib = $state(false);
  let past = $state.raw<string[]>([]);
  /** Keep how the page is now, for Undo. */
  const step = () => { past = [...past, JSON.stringify({ name: page!.name, tiles: page!.tiles, which: page!.which })]; };
  /** Change the tiles, so that Undo can put them back. */
  function edit(f: (l: MyTile[]) => void, also?: (p: NonNullable<typeof page>) => void) {
    step();
    change(id, (p) => { f(p.tiles); also?.(p); });
  }
  function undo() {
    const last = JSON.parse(past.at(-1)!);
    past = past.slice(0, -1);
    change(id, (p) => { p.name = last.name; p.tiles = last.tiles; p.which = last.which; });
  }
  const at = (l: MyTile[], i: number) => l.findIndex((t) => t.id === tiles[i].id);
  const move = (from: number, to: number) => edit((l) => { const b = at(l, to), [t] = l.splice(at(l, from), 1); l.splice(b, 0, t); });
  function settings(t: MyTile) {
    tileSettings($state.snapshot(t) as MyTile, page!, (x, all) => edit((l) => {
      l[l.findIndex((y) => y.id === x.id)] = x;
      if (all) for (const y of l) delete y.which;
    }, (p) => { if (all) p.which = x.which; }));
  }
  function add(k: string) {
    step();
    addTile(id, { k, w: ownTiles[k].s });
    const t = page!.tiles.at(-1)!;
    if (k === 'links' || k === 'note') settings(t);
  }
  const done = () => { editing = lib = false; past = []; };
</script>

{#if !page}
  <Page title="Not found" area="My pages"><NoticeTile kind="warn" text={['There is no such page in this browser.', { text: 'Back to the dashboard', to: 'dash' }]} /></Page>
{:else}
  <Page title={page.name} area="My pages" live={!editing} sub={editing ? 'Drag tiles or use the arrows. Changes are kept as you go.' : 'Your own page, kept in this browser'}
    buttons={editing ? [{ label: '+ Add a tile', run: () => (lib = true) }, { label: 'Undo', run: undo, off: !past.length }, { label: 'Page settings', run: () => pageSettings(page, step) }, { label: 'Delete page', run: () => deletePage(page) }, { label: 'Done', run: done, look: 'main' }] : [{ label: 'Edit page', run: () => (editing = true) }]}>
    {#snippet head()}{#if !editing && firstLive}<LiveControls />{/if}{/snippet}
    {#if mine.lost}<NoticeTile kind="warn" text="This browser didn't keep the last change: its storage is full or turned off." />{/if}
    {#if !o.loaded}<NoticeTile kind={cluster.failed ? 'warn' : 'info'} text={cluster.failed ? "Can't get data from Proxmox. Trying again every 5 seconds." : 'Loading…'} />
    {:else}
      {#if !tiles.length}<NoticeTile text="This page is empty." buttons={[{ label: '+ Add a tile', run: () => { editing = lib = true; } }]} />{/if}
      <Arrange {editing} items={tiles.map((t) => ({ id: t.id, w: t.w, name: t.title || ownTiles[t.k].t }))} {move} width={(i, w) => edit((l) => { l[at(l, i)].w = w; })} remove={(i) => edit((l) => { l.splice(at(l, i), 1); })} settings={(i) => settings(tiles[i])}>
        {#snippet tile(i)}{@const t = tiles[i]}<Widget {o} k={t.k} kind={t.of ?? 'hv'} own={t} which={t.which ?? page.which} note={firstLive === t.id} onEdit={() => settings(t)} />{/snippet}
      </Arrange>
    {/if}
  </Page>
  {#if lib && editing}<Library groups={OWN} {add} close={() => (lib = false)} />{/if}
{/if}
