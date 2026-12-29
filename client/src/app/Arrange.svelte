<script lang="ts">
  // The tiles of a dashboard or a page of one's own, which people arrange
  // themselves: drag or arrows to move, − and + for the smallest width.
  import { Place } from './tiles';
  import { SIZES } from '../lib/mypages.svelte';
  import type { Snippet } from 'svelte';
  let { items, editing, move, width, remove, settings, tile }: {
    items: { id: string; w: number; name: string }[]; editing: boolean;
    move: (from: number, to: number) => void; width: (i: number, w: number) => void; remove: (i: number) => void; /** opens what a tile shows, where that can be chosen */ settings?: (i: number) => void; tile: Snippet<[number]>;
  } = $props();
  let from = $state<number | null>(null);
  let over = $state<number | null>(null);
  const sizeName = (n: number) => (n === 0 ? 'Fits its content' : n === 9999 ? 'Whole row' : `From ${n} px`);
  const step = (i: number, by: number) => width(i, SIZES[SIZES.indexOf(items[i].w) + by]);
</script>

{#each items as it, i (it.id)}
  <Place width={it.w === 9999 ? 'row' : it.w || undefined} role="group" aria-label={editing ? it.name : undefined} class={['w', { editing, drag: from === i, over: over === i && from !== i }]} draggable={editing}
    ondragstart={(e) => { from = i; e.dataTransfer?.setData('text/plain', it.id); }}
    ondragover={(e) => { if (from === null) return; e.preventDefault(); over = i; }}
    ondrop={(e) => { e.preventDefault(); if (from !== null && from !== i) move(from, i); from = over = null; }}
    ondragend={() => { from = over = null; }}>
    <div class="cell" class:editing>
      {#if editing}<div class="wt">
        <button class="btn g" disabled={!i} onclick={() => move(i, i - 1)} title="Move left" aria-label="Move left">←</button><button class="btn g" disabled={i === items.length - 1} onclick={() => move(i, i + 1)} title="Move right" aria-label="Move right">→</button>
        <span class="sp"></span>
        <button class="btn g" disabled={it.w === SIZES[0]} onclick={() => step(i, -1)} title="Narrower" aria-label="Narrower">−</button><span class="px" title="The smallest width. What is left of a line is shared.">{sizeName(it.w)}</span><button class="btn g" disabled={it.w === SIZES.at(-1)} onclick={() => step(i, 1)} title="Wider" aria-label="Wider">+</button>
        <span class="sp"></span>
        {#if settings}<button class="btn g" onclick={() => settings(i)}>Settings</button>{/if}<button class="btn g" onclick={() => remove(i)} title="Remove" aria-label="Remove">✕</button>
      </div>{/if}
      <div class="body" inert={editing}>{@render tile(i)}</div>
    </div>
  </Place>
{/each}

<style>
  .cell, .body { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; }
  .cell.editing { grid-template-rows: auto 1fr; gap: 6px; }
  :global(.w.editing) { cursor: grab; outline: 1px dashed var(--mute); outline-offset: 3px; border-radius: var(--r); }
  .editing > .body { opacity: .75; }
  .wt { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
  .wt .btn { padding: 3px 9px; font-size: var(--fs-sm); }
  .wt .btn:disabled { opacity: .4; cursor: not-allowed; }
  .px { color: var(--mute); font-size: var(--fs-sm); white-space: nowrap; }
  .sp { flex: 1; }
  :global(.w.drag) { opacity: .4; }
  :global(.w.over) { outline: 2px solid var(--acc); }
</style>
