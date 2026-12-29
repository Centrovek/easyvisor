<script lang="ts">
  // Label / value rows, under headings where their group changes. A row that
  // differs from its default gets an edge, a default one says so; the tile and
  // each row can have an edit button.
  import Tile from './Tile.svelte';
  import CellView from './CellView.svelte';
  import RowActs from '../RowActs.svelte';
  import { cellText, factGroups, factState, isBlank } from './cell';
  import { route } from '../router.svelte';
  import { pageOf } from './choices';
  import type { Empty, Fact, Frame } from './types';
  let { facts, onEdit, no = '', pick = false, onlyChanged = false, empty = null, summary = '', title = '', acts, ...frame }: Frame & {
    facts: (Fact | false | null | undefined | '')[] | null; onEdit?: () => void; /** why the user can't edit */ no?: string;
    /** Offers "Changed only", remembered for this tile. */ pick?: boolean; /** set by the page, for several tiles at once */ onlyChanged?: boolean; empty?: Empty | null; summary?: string;
  } = $props();
  const key = $derived(`ev_changed_${pageOf(route.path)}|${cellText(title)}`);
  let mine = $state(false);
  $effect.pre(() => { mine = pick && localStorage.getItem(key) === '1'; });
  const list = $derived((facts ?? []).filter((f): f is Fact => !!f).map((f) => ({ ...f, ...factState(f) })));
  const shown = $derived(list.filter((f) => !(mine || onlyChanged) || f.changed));
</script>

{#snippet head()}{#if pick}<label class="co"><input type="checkbox" checked={mine} onchange={(e) => { mine = e.currentTarget.checked; if (mine) localStorage.setItem(key, '1'); else localStorage.removeItem(key); }} />Changed only</label>{/if}{/snippet}

<Tile {...frame} {title} {summary} actions={head} acts={acts ?? (onEdit ? { edit: onEdit, no, label: cellText(title) } : undefined)} loading={facts === null} empty={facts && !list.length ? empty : null} kind="facts">
  {#each factGroups(shown) as [g, fs], i (g + i)}
    {#if g}<h4>{g}</h4>{/if}
    {#each fs as f, j (f.label + j)}
      <div class="f" class:chg={f.changed} class:adv={f.adv}><span>{f.label}{#if f.help}<small>{f.help}</small>{/if}</span>
        <span class="v">{#if f.dot != null}<span class="dot {f.dot}"></span>{/if}{#if isBlank(f.val)}{f.def ?? '—'}{:else}<CellView c={f.val} />{/if}{#if f.isDefault}{' '}<small class="t-def">default</small>{/if}{#if f.acts}<RowActs label={f.label} {...f.acts} />{/if}</span></div>
    {/each}
  {:else}{#if list.length}<div class="none">Everything is at its default.</div>{/if}{/each}
</Tile>

<style>
  h4 { margin: 10px 0 2px; font-size: var(--fs-sm); color: var(--mute); font-weight: 600; }
  h4:first-child { margin-top: 0; }
  :global(.ev-root.showadv) .f.adv { display: flex !important; }
  .f { display: flex; justify-content: space-between; gap: 12px; padding: var(--row-pad) 0; border-top: 1px solid var(--row-line); }
  .f:first-child, h4 + .f { border-top: 0; }
  .v { text-align: right; min-width: 0; overflow-wrap: anywhere; }
  .f > span > small { display: block; color: var(--mute); font-size: 11px; }
  .f small.t-def { display: inline; margin-left: 6px; }
  .chg { box-shadow: inset 3px 0 0 var(--acc); padding-left: 10px; }
  .co { display: inline-flex; align-items: center; gap: 6px; color: var(--mute); font-size: var(--fs-sm); cursor: pointer; }
  .none { color: var(--mute); }
</style>
