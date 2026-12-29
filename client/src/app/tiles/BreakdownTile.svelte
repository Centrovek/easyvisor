<script lang="ts">
  // Shares of a whole: the biggest items until `cover` of the total is shown,
  // or as many as the tile has room for; the rest as "everything else".
  import Obj from '../Obj.svelte';
  import Tile from './Tile.svelte';
  import { Slot } from './heights.svelte';
  import { shares } from './cell';
  import type { Empty, Frame, ObjRef } from './types';
  let { items, fmt = (n: number) => String(n), cover = 0.8, empty = { title: 'Nothing to break down' }, ...frame }: Frame & {
    items: { label: string; value: number; obj?: ObjRef; to?: string }[] | null; fmt?: (n: number) => string; cover?: number; empty?: Empty;
  } = $props();
  const COLORS = ['var(--acc)', 'var(--vm-fg)', 'var(--ok)', 'var(--warn)', 'var(--ct-fg)', 'var(--acc2)'];
  const slot = new Slot();
  let el = $state<HTMLElement>();
  const all = $derived(shares(items ?? [], cover));
  const view = $derived(shares(items ?? [], cover, slot.n));
  const p = (v: number) => (view.total ? Math.round((v / view.total) * 100) : 0);
</script>

<Tile {...frame} loading={items === null} empty={items && !view.total ? empty : null} summary={view.total ? fmt(view.total) + ' in all' : ''} kind="breakdown" {slot} rows={{ want: all.top.length, el: () => el }}>
  <div class="stack">{#each view.top as x, i (i)}<i style="width:{(x.value / view.total) * 100}%;background:{COLORS[i % COLORS.length]}" title={x.label}></i>{/each}</div>
  <div bind:this={el} data-rows="list">{#each view.top as x, i (i)}<div class="t-row" data-row><span><i class="t-sw" style="background:{COLORS[i % COLORS.length]}"></i>{#if x.to}<a href="#/{x.to}">{#if x.obj}<Obj {...x.obj} label={x.label} />{:else}{x.label}{/if}</a>{:else if x.obj}<Obj {...x.obj} label={x.label} />{:else}{x.label}{/if}</span><span>{fmt(x.value)} <small>{p(x.value)}%</small></span></div>{/each}</div>
  {#if view.rest > 0}<div class="t-row mute"><span><i class="t-sw"></i>Everything else</span><span>{fmt(view.rest)} <small>{p(view.rest)}%</small></span></div>{/if}
</Tile>

<style>
  .stack { display: flex; height: 12px; border-radius: var(--cell-r); overflow: hidden; background: var(--panel2); margin-bottom: 8px; }
  .stack i { display: block; }
  .t-row { display: flex; justify-content: space-between; gap: 10px; padding: 4px 0; }
  .t-row small, .mute { color: var(--mute); }
  .t-sw { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 8px; background: var(--panel2); vertical-align: -1px; }
</style>
