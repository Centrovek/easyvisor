<script lang="ts">
  // Lines with a mark each. With `status`, a colour in words on top that sums them up.
  import Named from '../Named.svelte';
  import Tile from './Tile.svelte';
  import CellView from './CellView.svelte';
  import Marks from './Marks.svelte';
  import { flexOf, minOf, provideSpot, theSpot } from './widths.svelte';
  import type { Cell, Frame, Mark } from './types';
  let { marks, status, note, below, summary, ...frame }: Omit<Frame, 'buttons'> & { marks: Mark[] | null; status?: { tone: 'ok' | 'warn' | 'bad' | 'none'; word: string; head: string; text: string }; note?: Cell; /** A wide button under the lines. */ below?: { label: string; run: () => void; no?: string }; summary?: string } = $props();
  // the frame around the tile has the width, not the tile
  const spot = theSpot();
  provideSpot();
  const least = $derived(minOf('marks', frame.width));
  $effect(() => { if (spot) spot.need = least; });
</script>

<div class="mk" style={spot ? undefined : flexOf(least)} class:st={!!status} class:t-none={status?.tone === 'none'} class:t-ok={status?.tone === 'ok'} class:t-warn={status?.tone === 'warn'} class:t-bad={status?.tone === 'bad'}>
  <Tile {...frame} summary={summary ?? ''} loading={marks === null} kind="marks" actions={status ? word : undefined}>
    {#if status}<p class="hd"><Named text={status.head} /></p><p class="tx"><Named text={status.text} /></p>{/if}
    <Marks list={marks ?? []} />
    {#if below}<button class="btn g wide" disabled={!!below.no} title={below.no || undefined} onclick={below.run}>{below.label}</button>{/if}
    {#if note}<p class="nt"><CellView c={note} /></p>{/if}
  </Tile>
</div>
{#snippet word()}<span class="word"><i aria-hidden="true"></i>{status?.word}</span>{/snippet}

<style>
  .mk { min-width: 0; max-width: 100%; box-sizing: border-box; --tone: var(--line); }
  .t-none { --tone: var(--mute); }
  .t-ok { --tone: var(--ok); }
  .t-warn { --tone: var(--warn); }
  .t-bad { --tone: var(--bad); }
  .mk > :global(.tile) { height: 100%; box-sizing: border-box; }
  .st > :global(.tile) { border-top: 4px solid var(--tone); }
  .word { display: inline-flex; gap: 8px; align-items: center; color: var(--tone); font-weight: 600; font-size: 14px; }
  .word i { width: 12px; height: 12px; border-radius: 50%; background: var(--tone); }
  .hd { margin: 0 0 4px; font-size: 17px; font-weight: 650; line-height: 1.35; }
  .tx { margin: 0 0 12px; color: var(--mute); }
  .wide { width: 100%; margin: 10px 0 12px; min-height: 38px; }
  .nt { margin: 0; padding-top: 10px; border-top: 1px solid var(--line); color: var(--mute); }
</style>
