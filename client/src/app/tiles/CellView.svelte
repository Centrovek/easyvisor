<script lang="ts">
  // Draws a cell (types.ts, Part): words, names with status dots, chips, bars, links.
  import Named from '../Named.svelte';
  import Obj from '../Obj.svelte';
  import RowActs from '../RowActs.svelte';
  import Bar from './Bar.svelte';
  import Icon from './Icon.svelte';
  import Self from './CellView.svelte';
  import { lock } from '../../lib/rights.svelte';
  import { nav } from '../router.svelte';
  import type { Cell, Part } from './types';
  let { c }: { c: Cell } = $props();
  /** A number followed by its bar is one thing: both go on one line. */
  function paired(l: Cell[]): Cell[] {
    const out: Cell[] = [];
    for (const x of l) {
      const last = out.at(-1), bar = typeof x === 'object' && x && !Array.isArray(x) ? x.bar : undefined;
      if (bar && typeof last === 'string') out[out.length - 1] = { text: last, bar };
      else if (x != null && x !== false && x !== '') out.push(x);
    }
    return out;
  }
  const p = $derived(typeof c === 'object' && c && !Array.isArray(c) ? (c as Part) : null);
</script>

{#snippet words(p: Part)}{#if p.icon != null}<Icon src={p.icon} name={String(p.text ?? '')} />{/if}{#if p.dot != null}<span class="dot {p.dot}"></span>{/if}{#if p.obj}<Obj {...p.obj} label={p.text != null ? String(p.text) : undefined} id={p.id} />{:else if p.strong}<b>{p.text}</b>{:else if typeof p.text === 'string'}<Named text={p.text} />{:else}{p.text}{/if}{/snippet}

{#if Array.isArray(c)}{#each paired(c) as x, i (i)}{#if i && !(typeof x === 'string' && /^[,.;:)]/.test(x)) && !(typeof x === 'object' && !Array.isArray(x) && (x as Part).br)}{' '}{/if}<Self c={x} />{/each}
{:else if p}{#if p.br}<br>{/if}<span class={[p.tone && 't-' + p.tone, p.adv && 'adv', p.icon != null && 'pic']} title={p.title}>{#if p.to != null}<a class="z" href="#/{p.to}" onclick={(e) => { e.stopPropagation(); if (!e.ctrlKey && !e.metaKey && !e.shiftKey) nav(p.to!)(e); }}>{@render words(p)}</a>{:else if p.href}<a class="z" href={p.href} target="_blank" rel="noopener" onclick={(e) => e.stopPropagation()}>{@render words(p)}</a>{:else if p.run}<button class="lnk z" {...lock(p.no ?? '')} onclick={(e) => { e.stopPropagation(); p.run!(); }}>{@render words(p)}</button>{:else if !p.bar || typeof p.text !== 'string' || p.obj}{@render words(p)}{/if}{#if p.chip}<span class="chip" style={p.bg ? `background:${p.bg};color:${p.fg ?? 'inherit'}` : undefined}>{p.chip}</span>{/if}{#if p.mono != null}<code>{p.mono}</code>{/if}{#if p.small}<small><Named text={p.small} /></small>{/if}{#if p.bar}<Bar b={p.bar} text={typeof p.text === 'string' && !p.obj && !p.run && !p.to && !p.href ? p.text : undefined} />{/if}{#if p.acts}<RowActs {...p.acts} />{/if}{#if p.comma && !p.obj},{/if}</span>
{:else if typeof c === 'string'}<Named text={c} />{:else if c != null && c !== false}{c}{/if}

<style>
  .t-mute, small { color: var(--mute); }
  .t-warn { color: var(--warn-text); }
  .t-bad { color: var(--bad-text); }
  .t-ok { color: var(--ok-text); }
  .chip { margin-right: 0; }
  .pic { display: inline-flex; align-items: center; }
  code { font-family: var(--font-mono); font-size: var(--fs-sm); overflow-wrap: anywhere; }
  .z { position: relative; z-index: 1; }
  .lnk { background: none; border: 0; padding: 0; color: var(--acc); font: inherit; cursor: pointer; }
</style>
