<script lang="ts">
  // One screen of a guide: a big heading, what to know, and one main button.
  // For work with several parts, where a person needs one thing at a time.
  import type { Snippet } from 'svelte';
  import Named from '../Named.svelte';
  import CellView from './CellView.svelte';
  import MarkIcon from './MarkIcon.svelte';
  import Marks from './Marks.svelte';
  import { lock } from '../../lib/rights.svelte';
  import { Slot, theHeights } from './heights.svelte';
  import { flexOf, KIND, type Width } from './widths';
  import type { Btn, Cell, Mark, Offer, Ready } from './types';
  let { title, sub, values = [], parts, marks = [], offers, warn, buttons = [], note, width = KIND.guide, children }: {
    title: Cell; sub?: Cell; /** What to type in somewhere else. */ values?: { label: string; val: string }[];
    /** Things to have ready, as cards. `note`: what a reference on them means. */ parts?: { title: string; list: Ready[]; note?: string[] };
    marks?: Mark[]; /** What a person may do as well. */ offers?: { title: string; list: Offer[]; note?: string }; warn?: Cell;
    /** The main one first. */ buttons?: (Btn | null | undefined | false | '')[]; /** A small line under the buttons. */ note?: Cell; width?: Width; children?: Snippet;
  } = $props();
  const shown = $derived(buttons.filter((b): b is Btn => !!b));
  const slot = new Slot(), heights = theHeights();
  let box = $state<HTMLElement>(), inner = $state<HTMLElement>();
  $effect(() => { slot.box = box; slot.inner = inner; if (box && inner && heights) return heights.add(slot); });
</script>

<section class="guide" style={flexOf(width)} data-tile="guide" bind:this={box}><div class="in" bind:this={inner}>
  <div class="hd"><h2><CellView c={title} /></h2>{#if sub}<p><CellView c={sub} /></p>{/if}</div>
  {#if values.length}<dl>{#each values as v, i (i)}<div class="card"><dt>{v.label}</dt><dd>{v.val}</dd></div>{/each}</dl>{/if}
  {#if parts?.list.length}<div><h3>{parts.title}</h3>
    <ul class="parts">{#each parts.list as p (p.key)}<li class="card"><span class="lb">{p.label}</span><strong>{p.size}{#if p.ref}<sup>1</sup>{/if}</strong>{#if p.need}<span class="nd" class:must={p.must}>{p.need}</span>{/if}</li>{/each}</ul>
    {#if parts.note?.length}<p class="fn">{#each parts.note as t, i (i)}{#if i}<br />{:else if parts.list.some((p) => p.ref)}<sup>1</sup>{' '}{/if}{t}{/each}</p>{/if}</div>{/if}
  {@render children?.()}
  {#if marks.length}<Marks list={marks} />{/if}
  {#if offers?.list.length}<div><h3>{offers.title}</h3>
    <ul class="offers">{#each offers.list as o (o.title)}<li class="card"><span class="ot"><strong><Named text={o.title} /></strong><small><Named text={o.text} /></small></span><button class="btn g" {...lock(o.button.no ?? '', o.button.off, o.button.title)} onclick={o.button.run}>{o.button.label}</button></li>{/each}</ul>
    {#if offers.note}<p class="on"><Named text={offers.note} /></p>{/if}</div>{/if}
  {#if warn}<p class="warn" role="note"><MarkIcon k="warn" /><span><CellView c={warn} /></span></p>{/if}
  {#if shown.length}<div class="bt">{#each shown as b, i (i)}<button class={b.look === 'main' ? 'btn main' : b.look === 'bad' ? 'quiet red' : b.look === 'box' ? 'btn g main' : 'quiet'} {...lock(b.no ?? '', b.off, b.title)} onclick={b.run}>{b.label}</button>{/each}</div>{/if}
  {#if note}<p class="on"><CellView c={note} /></p>{/if}
</div></section>

<style>
  .guide { align-self: start; background: var(--panel); border: 1px solid var(--line); border-radius: var(--r); padding: 26px 28px; min-width: 0; max-width: 100%; box-sizing: border-box; font-size: 15px; line-height: 1.5; }
  .in { display: flex; flex-direction: column; gap: 18px; min-width: 0; }
  h2 { margin: 0; font-size: 28px; line-height: 1.25; font-weight: 650; overflow-wrap: anywhere; }
  .hd p { margin: 6px 0 0; color: var(--mute); max-width: 68ch; }
  h3 { margin: 0 0 8px; font-size: 15px; font-weight: 600; }
  dl, .parts, .offers { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 10px; }
  .card { background: var(--panel2); border-radius: var(--r); padding: 12px 14px; box-sizing: border-box; min-width: 0; }
  dl .card { flex: 1 1 28%; min-width: 150px; }
  dt, .lb { color: var(--mute); font-size: 13px; }
  dd { margin: 2px 0 0; font-size: 18px; font-weight: 600; overflow-wrap: anywhere; user-select: all; }
  .parts .card { flex: 1 1 240px; display: flex; flex-direction: column; gap: 4px; }
  .parts strong { font-size: 18px; font-weight: 600; }
  .nd { color: var(--mute); font-size: 14px; }
  .nd.must { color: var(--warn); }
  sup { font-size: .75em; line-height: 0; }
  .fn { margin: 10px 0 0; color: var(--mute); font-size: 12px; }
  .offers { flex-direction: column; flex-wrap: nowrap; }
  .offers .card { display: flex; flex-wrap: wrap; gap: 10px 14px; align-items: center; }
  .ot { flex: 1 1 320px; min-width: 0; }
  .ot strong { font-weight: 600; }
  small { display: block; color: var(--mute); font-size: 13px; }
  .on { margin: 0; color: var(--mute); font-size: 14px; }
  .offers + .on { margin-top: 10px; }
  .warn { margin: 0; display: flex; gap: 10px; padding: 12px 14px; border-radius: var(--r); border: 1px solid var(--warn); color: var(--warn-text); }
  .bt { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
  .btn.main { min-height: 42px; padding: 0 22px; font-size: 15px; font-weight: 600; }
  .quiet { min-height: 42px; padding: 0 12px; background: none; border: 0; border-radius: var(--r-sm); color: var(--acc); font: inherit; cursor: pointer; }
  .quiet:hover:not(:disabled) { text-decoration: underline; }
  .quiet:disabled { opacity: .5; cursor: default; }
  .quiet.red { color: var(--bad-text); }
  @media (max-width: 900px) { .guide { padding: 18px 16px; } h2 { font-size: 23px; } }
</style>
