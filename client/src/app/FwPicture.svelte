<script lang="ts">
  // A firewall drawn as what it does: an arrow for every rule, green through to
  // what is guarded, red up to its wall. Coming in on the left, going out on
  // the right; on a phone below each other. lib/fwpicture.ts works out the lanes.
  import type { Snippet } from 'svelte';
  import { CustomTile, type Act, type Cell, type Empty, type Frame } from './tiles';
  import { shortTags } from '../lib/tags.svelte';
  import CellView from './tiles/CellView.svelte';
  import RowActs from './RowActs.svelte';
  import { lock } from '../lib/rights.svelte';
  import { below, vp } from '../lib/fit.svelte';
  import { T } from '../lib/tokens.gen';
  import { inWords, type Dir, type Lane } from '../lib/fwpicture';

  let { lanes, center, state: st = 'on', stateText = '', words = true, acts, edit, no = '', empty = null, actions, ...frame }: Frame & {
    lanes: Record<Dir, Lane[]> | null; /** what is guarded: a guest, a node, a group */ center: Cell;
    /** 'off': these rules aren't applied now, so they are drawn faded. */ state?: 'on' | 'off'; /** said inside the wall */ stateText?: Cell; /** say it in sentences above */ words?: boolean;
    acts: (list: Lane[], l: Lane) => Act | null; /** undefined for a lane that can't be edited here */ edit: (l: Lane) => (() => void) | undefined; no?: string; empty?: Empty | null; actions?: Snippet;
  } = $props();

  const any = $derived(!!lanes && (lanes.in.length > 0 || lanes.out.length > 0 || lanes.forward.length > 0));
  const text = $derived(words && lanes ? inWords(lanes) : []);
  const small = (l: Lane): string[] => [
    l.iface ? `only on ${l.iface}` : '', l.note ?? '',
    l.off ? 'turned off' : l.never ? 'does nothing: an earlier rule decides' : '', l.reject && !l.rest ? 'the sender is told' : '', l.rest ? 'no rule matches' : '', l.builtin ? 'always allowed' : ''].filter(Boolean);

  // Only the rules scroll; what they guard stays where it is.
  // The drawing ends above the dock. Low on a page it gets what fits once the
  // page is scrolled to it. On a phone the page itself scrolls (see the styles).
  const LEAST = 280, HEAD = 130;
  let pic = $state<HTMLElement>();
  let top = $state(0);
  const under = $derived(below());
  const room = $derived.by(() => { const h = vp.h - under - 24, fits = h - top - 14; return Math.round(fits >= LEAST ? fits : Math.max(LEAST, h - T.headerH - HEAD)); });
  $effect(() => {
    const el = pic, main = el?.closest('main');
    if (!el || !main) return;
    // from the top of the page, so it doesn't change while scrolling
    const measure = () => { top = el.getBoundingClientRect().top - main.getBoundingClientRect().top + T.headerH; };
    const w = new ResizeObserver(measure);
    w.observe(main); measure();
    return () => w.disconnect();
  });
  const verdict = (l: Lane) => (l.allow === null ? 'Unknown' : l.allow ? 'Allowed' : 'Blocked');
  // the box in the middle is narrow
  shortTags();
</script>

{#snippet place(name: string, l: Lane)}<div class="bx" class:rest={l.rest || l.builtin}><span>{name}</span>{#each small(l) as s, i (i)}<small>{s}</small>{/each}</div>{/snippet}
{#snippet line(list: Lane[], i: number)}{@const l = list[i]}{@const a = acts(list, l)}<div class="mid">
  <span class="what">{l.what}</span>
  <span class="ar" role="img" aria-label={verdict(l)} title={verdict(l)}><i></i><b>{l.allow === null ? '?' : l.allow ? '' : '✕'}</b></span>
  {#if a}<RowActs {...a} />{/if}
</div>{/snippet}
{#snippet lane(list: Lane[], i: number)}{@const l = list[i]}{@const go = edit(l)}
  {#if l.group && l.group !== list[i - 1]?.group || l.group && l.rule !== list[i - 1]?.rule}<div class="gh">Security group <b>{l.group}</b></div>{/if}
  {#if l.cluster && !list[i - 1]?.cluster}<div class="gh"><CellView c={['From the', { text: "cluster's rules", to: 'firewall' }]} /></div>{/if}
  <div class={['way', 'd-' + l.dir, l.allow === null ? 'dk' : l.allow ? 'ok' : 'no']} class:dim={l.off || l.never} class:gr={!!l.group}>
    {#if go}<button class="hit" {...lock(no, false, 'Edit')} aria-label={`Edit rule ${l.rule!.pos}: ${l.what}`} onclick={go}></button>{/if}
    {#if l.dir !== 'out'}{#if l.from}{@render place(l.dir === 'in' && !l.toAny && l.to && !l.rest && !l.builtin ? `${l.from} to ${l.to}` : l.from, l)}{:else}<span></span>{/if}{/if}
    {@render line(list, i)}
    {#if l.dir === 'out'}{@render place(!l.fromAny && !l.rest ? `${l.to}, sent from ${l.from}` : l.to, l)}{/if}
    {#if l.dir === 'forward'}<div class="bx" class:rest={l.rest}>{l.to}</div>{/if}
  </div>
{/snippet}

<!-- custom: no tile type has arrows that stop at a wall and rows that belong to a middle box -->
<CustomTile {...frame} loading={!lanes} empty={lanes && !any ? empty : null} {actions}>
  {#if lanes}
    {#if text.length}<p class="say" class:faded={st === 'off'}>{#if st === 'off'}<b>If it were in force:</b>{' '}{/if}{text.join(' ')}</p>{/if}
    {#if lanes.in.length || lanes.out.length}<div class="pic" class:off={st === 'off'} bind:this={pic} style="--room:{room}px;--under:{under}px;--over:{T.headerH}px">
      <div class="col ci"><div class="colh">Coming in, first match wins</div>{#each lanes.in as l, i (l.key)}{@render lane(lanes.in, i)}{/each}</div>
      <div class="wall">{#if stateText}<span class="st"><CellView c={stateText} /></span>{/if}<div class="nm"><CellView c={center} /></div></div>
      <div class="col co"><div class="colh">Going out, first match wins</div>{#each lanes.out as l, i (l.key)}{@render lane(lanes.out, i)}{/each}</div>
    </div>{/if}
    {#if lanes.forward.length}<div class="fw" class:off={st === 'off'}><div class="colh">Passing through, first match wins</div>{#each lanes.forward as l, i (l.key)}{@render lane(lanes.forward, i)}{/each}</div>{/if}
  {/if}
</CustomTile>

<style>
  .say { margin: 0 0 14px; max-width: 90ch; }
  .faded { color: var(--mute); }
  .pic { display: grid; grid-template-columns: minmax(0, 1fr) minmax(130px, 190px) minmax(0, 1fr); max-height: var(--room); overflow-y: auto; }
  .col { display: flex; flex-direction: column; gap: 8px; padding: 0 0 8px; min-width: 0; }
  .colh, .gh { color: var(--mute); font-size: var(--fs-sm); }
  .pic .colh { position: sticky; top: -2px; z-index: 2; background: var(--panel); padding: 6px 0 4px; }
  .co > .colh, .co > .gh { text-align: right; }
  .gh { margin-top: 4px; }
  .fw { display: grid; gap: 8px; }
  .pic + .fw { margin-top: 18px; }
  .way { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); align-items: center; border-radius: var(--cell-r); }
  .way.d-out { grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); }
  .way.d-forward { grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr) minmax(0, 1fr); }
  .ok { --c: var(--ok); } .no { --c: var(--bad); } .dk { --c: var(--mute); }
  .bx { background: var(--panel2); border: 1px solid var(--line); border-radius: var(--cell-r); padding: 6px 10px; min-width: 0; overflow-wrap: anywhere; }
  .bx small { display: block; color: var(--mute); font-size: var(--fs-sm); }
  .bx.rest { border-style: dashed; color: var(--mute); }
  .gr .bx { border-left: 3px solid var(--acc2); }
  .d-out.gr .bx { border-left-width: 1px; border-left-color: var(--line); border-right: 3px solid var(--acc2); }
  .dim .bx, .dim .what, .dim .ar, .off .ar { opacity: .45; }
  .dim .ar i, .off .ar i { background: repeating-linear-gradient(90deg, var(--c) 0 6px, transparent 6px 11px); }
  .mid { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: center; align-content: center; min-width: 0; min-height: 44px; }
  .what { font-size: var(--fs-sm); text-align: center; overflow-wrap: anywhere; padding: 0 6px; }
  .ar { display: flex; align-items: center; width: 100%; height: 14px; }
  .ar i { flex: 1; height: 2px; background: var(--c); }
  .ar b { color: var(--c); font-size: 13px; line-height: 14px; padding: 0 1px 0 3px; }
  .ok .ar b { border-left: 9px solid var(--ok); border-top: 6px solid transparent; border-bottom: 6px solid transparent; padding: 0; height: 0; }
  /* going out, a blocked arrow stops just outside the wall it leaves */
  .d-out.no .ar i { flex: 0 0 14px; }
  .d-forward.no .ar i { flex: 0 0 45%; }
  .mid :global(.racts) { margin: 0; position: relative; z-index: 1; }
  .mid .ar + :global(.racts) { min-height: 24px; flex-wrap: wrap; justify-content: center; }
  .hit { position: absolute; inset: 0; background: none; border: 0; border-radius: inherit; padding: 0; cursor: pointer; }
  .hit:disabled { cursor: default; }
  .way:hover .hit:not(:disabled) { background: var(--row-hover); }
  .wall { position: sticky; top: 0; align-self: start; height: min(100%, var(--room)); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; text-align: center; border: 3px solid var(--acc); border-radius: var(--r); background: var(--panel2); padding: 14px 8px; min-width: 0; overflow-wrap: anywhere; }
  .off .wall { border-color: var(--mute); border-style: dashed; }
  .st { color: var(--mute); font-size: var(--fs-sm); }
  .nm { font-weight: 600; max-width: 100%; }
  @media (hover: hover) {
    .mid :global(.racts) { opacity: 0; }
    .way:hover :global(.racts), .way:focus-within :global(.racts) { opacity: 1; }
  }
  /* On a phone the wall runs down the right of what comes in, round the guest, and down the left of what goes out.
     The guest stays in sight: at the bottom while what comes in passes, at the top while what goes out does. */
  @media (max-width: 900px) {
    .pic { grid-template-columns: minmax(0, 1fr); max-height: none; overflow: visible; }
    .pic .colh { position: static; }
    .ci { border-right: 3px solid var(--acc); }
    .co { border-left: 3px solid var(--acc); }
    .wall { top: var(--over); bottom: var(--under); z-index: 2; height: auto; border-radius: var(--r) 0 var(--r) 0; padding: 10px; }
    .off .ci { border-right: 3px dashed var(--mute); }
    .off .co { border-left: 3px dashed var(--mute); }
    .ci .colh { padding-right: 8px; } .co .colh { padding-left: 8px; }
    .way.d-forward { grid-template-columns: minmax(0, 1fr) minmax(0, .8fr) minmax(0, 1fr); }
  }
</style>
