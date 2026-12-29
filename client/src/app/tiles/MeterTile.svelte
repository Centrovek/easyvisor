<script lang="ts">
  // Usage bars: each bar is a value out of a maximum, turning amber and red
  // past its thresholds. Several bars share one scale if `scale` is given.
  // `after` shows what the value would become.
  import Obj from '../Obj.svelte';
  import Tile from './Tile.svelte';
  import CellView from './CellView.svelte';
  import Bar from './Bar.svelte';
  import { barPct, barTone } from './cell';
  import type { Cell, Empty, Frame, ObjRef } from './types';
  type Row = { label: Cell; obj?: ObjRef; value: number; max: number; after?: number; text?: Cell; warn?: number; bad?: number; striped?: boolean; to?: string };
  let { bars, scale, summary = '', empty = null, ...frame }: Frame & { bars: Row[] | null; scale?: number; summary?: string; empty?: Empty | null } = $props();
  const of = (v: number, b: Row) => barPct({ value: v, max: scale ?? b.max });
  const say = (v: number, b: Row) => `${Math.round(barPct({ value: v, max: b.max }))}%`;
  /** The number of a bar that shows one value on its own scale: it goes on the bar's line. */
  const plain = (b: Row) => (b.after === undefined && !scale && !b.striped && (b.text == null || typeof b.text === 'string') ? b.text as string ?? say(b.value, b) : null);
</script>

{#snippet name(b: Row)}{#if b.obj}<Obj {...b.obj} />{' '}{/if}<CellView c={b.to != null ? { text: String(b.label), to: b.to } : b.label} />{/snippet}

<Tile {...frame} {summary} loading={bars === null} empty={bars && !bars.length ? empty : null} kind="meter">
  <div class="ms">{#each bars ?? [] as b, i (i)}{@const more = b.after !== undefined && b.after > b.value}{@const one = plain(b)}
    {#if one !== null}<div class="one"><span>{@render name(b)}</span><Bar {b} text={one} /></div>{:else}
    <div class="m"><div class="l"><span>{@render name(b)}</span><span>{#if b.text != null}<CellView c={b.text} />{:else if b.after !== undefined}{say(b.value, b)} → {say(b.after, b)}{:else}{say(b.value, b)}{/if}</span></div>
      <div class="bar2">{#if b.after !== undefined}<i class="af {barTone({ ...b, value: b.after })}" style="width:{of(b.after, b)}%"></i>{/if}<i class={barTone({ ...b, value: more ? b.after! : b.value })} class:striped={b.striped} class:less={b.after !== undefined && !more} style="width:{of(more ? b.value : b.after ?? b.value, b)}%"></i>{#if scale}<em style="left:{of(b.max, b)}%"></em>{/if}</div></div>{/if}
  {/each}</div>
</Tile>

<style>
  .ms { display: grid; grid-template-columns: fit-content(45%) minmax(0, 1fr); gap: 10px; font-size: var(--fs-sm); }
  .m { grid-column: 1 / -1; }
  .one { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: center; }
  .one > span:first-child { overflow-wrap: anywhere; }
  /* no room for bar and words beside each other: the words take two lines */
  .one :global(.n.long) { white-space: normal; min-width: min(8.5em, 60%); text-wrap: balance; }
  .one :global(.with .ub) { min-width: 20px; }
  .l { display: flex; justify-content: space-between; gap: 10px; font-size: var(--fs-sm); margin-bottom: 4px; }
  .l span:last-child { color: var(--mute); }
  .bar2 { position: relative; height: 10px; background: var(--line); border-radius: var(--cell-r); overflow: hidden; }
  .bar2 i { position: absolute; inset: 0 auto 0 0; background: var(--acc); }
  .bar2 i.w { background: var(--warn); }
  .bar2 i.b { background: var(--bad); }
  .bar2 i.af { opacity: .45; }
  .bar2 i.striped { background: repeating-linear-gradient(45deg, var(--warn), var(--warn) 5px, transparent 5px, transparent 10px); opacity: .7; }
  .bar2 em { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--text); }
</style>
