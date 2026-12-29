<script lang="ts">
  // The frame every tile shares: title, summary, header
  // buttons, and the loading / empty / error / no access states. Look comes
  // from the tile tokens, so themes change every tile at once.
  import type { Snippet } from 'svelte';
  import NoAccess from '../NoAccess.svelte';
  import RowActs from '../RowActs.svelte';
  import AddTo from '../AddTo.svelte';
  import Buttons from './Buttons.svelte';
  import CellView from './CellView.svelte';
  import { denied, unread } from '../../lib/rights.svelte';
  import { Slot, theHeights, type Rows } from './heights.svelte';
  import { flexOf, minOf, theSpot } from './widths.svelte';
  import type { Act, Btn, Cell, Empty, Frame } from './types';
  let { title = '', chip, sub, summary = '', width, need = 0, loading = false, error = '', empty = null, actions, buttons = [], acts, foot = [], children, kind = '', adv = false, what, path, why = '', pin, rows = null, slot = new Slot() }: Frame & {
    summary?: string; loading?: boolean; empty?: Empty | null; actions?: Snippet; children?: Snippet; kind?: string; rows?: Rows | null; slot?: Slot; /** the width its text needs, in pixels */ need?: number;
  } = $props();
  const notes = $derived([foot].flat(1).filter((x) => x != null && x !== false && x !== ''));
  const refused = $derived(path ? [path].flat().some(denied) : !!why);
  /** Nothing to show, but a request went wrong: that is no reason to say there is nothing. */
  const failed = $derived((loading || !!empty) && !!path && [path].flat().some(unread));
  const heights = theHeights();
  const spot = theSpot();
  const least = $derived(minOf(kind, width, need));
  $effect(() => { if (spot) spot.need = least; });
  let box = $state<HTMLElement>(), inner = $state<HTMLElement>();
  $effect(() => { slot.box = box; slot.inner = inner; if (box && inner && heights) return heights.add(slot); });
  $effect(() => { slot.rows = refused || failed || loading || error || empty ? null : rows; heights?.soon(); });
</script>

<section class="tile" style={spot ? undefined : flexOf(least)} class:adv data-tile={kind} bind:this={box}><div class="in" bind:this={inner}>
  {#if title || chip || summary || actions || acts || pin || buttons.some(Boolean)}
    <div class="th">{#if title || chip}<h3><CellView c={title} />{#if chip}{' '}<CellView c={chip} />{/if}</h3>{/if}{#if summary && !refused}<span class="sum">{summary}</span>{/if}<span class="tacts">{#if !refused}{@render actions?.()}{/if}<Buttons small list={buttons} />{#if acts}<RowActs {...acts} />{/if}{#if pin}<AddTo {pin} />{/if}</span></div>
  {/if}
  {#if sub}<p class="tsub"><CellView c={sub} /></p>{/if}
  {#if refused}<NoAccess what={what ?? ''} {path} no={why} />
  {:else if error}<div class="state t-bad" role="alert">{error}</div>
  {:else if failed}<div class="state t-bad" role="alert">{what ? `Couldn't read ${what} just now.` : "Couldn't read this just now."}</div>
  {:else if loading}<div class="state">Loading…</div>
  {:else if empty}<div class="state t-empty"><b>{empty.title}</b>{#if empty.text}<p><CellView c={empty.text} /></p>{/if}{#if empty.buttons?.length}<div class="eb"><Buttons list={empty.buttons} /></div>{/if}</div>
  {:else}{@render children?.()}{/if}
  {#if !refused && !loading && !failed}{#each notes as n, i (i)}<div class="foot"><CellView c={n as Cell} /></div>{/each}{/if}
</div></section>

<style>
  .tile { background: var(--panel); border: 1px solid var(--line); border-radius: var(--r); padding: var(--tile-pad); min-width: 0; max-width: 100%; box-sizing: border-box; }
  .in { min-width: 0; }
  .th { display: flex; align-items: center; gap: 10px; margin: 0 0 10px; min-height: 24px; flex-wrap: wrap; }
  h3 { margin: 0; font-size: var(--tile-title); font-weight: 600; color: var(--mute); }
  .sum { color: var(--mute); font-size: var(--fs-sm); }
  .tacts { margin-left: auto; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .tsub { margin: 0 0 10px; color: var(--mute); }
  .state { color: var(--mute); padding: 6px 0; }
  .state.t-bad { color: var(--bad-text); }
  .t-empty { text-align: center; padding: 14px 10px; }
  .t-empty b { color: var(--text); font-weight: 600; }
  .t-empty p { margin: 6px auto 0; max-width: 520px; }
  .eb { margin-top: 12px; }
  .foot { color: var(--mute); font-size: var(--fs-sm); margin-top: 8px; }
</style>
