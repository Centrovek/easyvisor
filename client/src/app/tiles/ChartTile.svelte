<script lang="ts">
  // Values over time: lines on a shared scale, or stacked bars you can pick.
  // Pointing at it shows the values there. Give `series`, or `load` to let the
  // tile fetch them for a time range chosen in its header.
  import Tile from './Tile.svelte';
  import { RANGES, type Range } from '../../lib/graphs';
  import ShortTags from '../ShortTags.svelte';
  import Obj from '../Obj.svelte';
  import type { Empty, Frame, ObjRef } from './types';
  type S = { label: string; points: (number | null)[]; color?: string; /** the node or guest the line is about: its name gets its status dot */ obj?: ObjRef };
  type B = { /** the time it stands for, in words */ label: string; values: number[]; title?: string };
  let { series, load, times, window, bars, parts = [], onPick, max, fmt = (n: number) => String(Math.round(n)), summary = '', empty = null, ends, title = '', ...frame }: Frame & {
    series?: S[] | null; /** when each point was, in seconds: also where it stands */ times?: number[]; /** how many seconds the width stands for, up to the last point; not set = from the first one */ window?: number; load?: (range: Range) => Promise<{ series: S[]; times?: number[] }>;
    /** Stacked bars: `values` in the order of `parts`, drawn from the bottom up. */ bars?: B[] | null; parts?: { label: string; color: string }[]; onPick?: (i: number) => void; /** what stands under the first and the last bar */ ends?: [string, string];
    max?: number; fmt?: (n: number) => string; summary?: string; empty?: Empty | null;
  } = $props();
  const COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)'];
  const W = 300, H = 90;
  let range = $state<Range>('hour');
  let got = $state.raw<{ series: S[]; times?: number[] } | null>(null);
  $effect(() => {
    if (!load) return;
    const r = range, f = load; let off = false;
    got = null;
    const run = async () => { const x = await f(r).catch(() => ({ series: [] })); if (!off) got = x; };
    run();
    const t = setInterval(run, r === 'hour' ? 60000 : 300000);
    return () => { off = true; clearInterval(t); };
  });
  const lines = $derived(load ? got?.series ?? null : series === undefined ? [] : series);
  const at = $derived(load ? got?.times : times);
  const n = $derived(bars ? bars.length : Math.max(0, ...(lines ?? []).map((s) => s.points.length)));
  const sum = (b: B) => b.values.reduce((a, v) => a + v, 0);
  const top = $derived(max ?? Math.max(1, ...(bars ? bars.map(sum) : (lines ?? []).flatMap((s) => s.points.filter((p): p is number => p != null)))));
  /** Where point i stands across the width, 0 to 1. */
  const x = $derived.by(() => {
    if (!at || at.length < 2) return (i: number) => i / Math.max(1, n - 1);
    const t = at, end = t[t.length - 1], wide = Math.max(1, window ?? end - t[0]);
    return (i: number) => 1 - (end - t[i]) / wide;
  });
  const path = (pts: (number | null)[]) => pts.map((p, i) => (p == null ? '' : `${i === 0 || pts[i - 1] == null ? 'M' : 'L'}${(x(i) * W).toFixed(1)},${(H - (p / top) * H).toFixed(1)}`)).join('');
  const last = (s: S) => [...s.points].reverse().find((p) => p != null);

  let hot = $state<number | null>(null);
  const point = (e: PointerEvent) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); const to = (e.clientX - b.left) / b.width; let best: number | null = null; for (let i = 0; i < n; i++) if (best === null || Math.abs(x(i) - to) < Math.abs(x(best) - to)) best = i; hot = best; };
  const show = (s: S) => (hot !== null ? s.points[hot] : last(s));
  const when = (t: number) => new Date(t * 1000).toLocaleString([], window && window <= 3600 ? { hour: '2-digit', minute: '2-digit', second: '2-digit' } : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
</script>

{#snippet head()}{#if load}<select bind:value={range} aria-label="How far back">{#each RANGES as [k, l] (k)}<option value={k}>{l}</option>{/each}</select>{/if}{/snippet}

<Tile {...frame} {title} {summary} actions={head} loading={bars === undefined ? lines === null : bars === null} empty={(bars === undefined ? lines && !n : bars && !bars.length) ? empty : null} kind="chart">
  {#if bars}
    <div class="t-legend">{#each parts as p (p.label)}<span><i class="sq" style="background:{p.color}"></i>{p.label}</span>{/each}<span class="mx" aria-live="polite">{#if hot !== null && bars[hot]}{bars[hot].title ?? `${bars[hot].label}: ${fmt(sum(bars[hot]))}`}{:else if onPick}Point at a bar for its numbers, or pick it to see only that time{/if}</span></div>
    <div class="plot"><div class="axis"><span>{fmt(top)}</span><span>{fmt(top / 2)}</span><span>0</span></div>
      <div class="bars" role="group" onmouseleave={() => (hot = null)}>{#each bars as b, i (i)}<button class="col" class:hot={hot === i} disabled={!onPick || !sum(b)} aria-label={b.title ?? `${b.label}: ${fmt(sum(b))}`} onmouseenter={() => (hot = i)} onfocus={() => (hot = i)} onblur={() => (hot = null)} onclick={() => onPick?.(i)}>{#each b.values.map((v, j) => ({ v, c: parts[j]?.color ?? COLORS[j] })).reverse() as x, j (j)}{#if x.v}<i style="height:{(x.v / top) * 100}%;background:{x.c}"></i>{/if}{/each}</button>{/each}</div>
      {#if ends}<div class="ends"><span>{ends[0]}</span><span>{ends[1]}</span></div>{/if}</div>
  {:else}
    <!-- svelte-ignore a11y_no_static_element_interactions: the values are in the legend too -->
    <div class="graph" onpointermove={point} onpointerleave={() => (hot = null)}>
      <svg viewBox="0 0 {W} {H}" preserveAspectRatio="none" role="img" aria-label={typeof title === 'string' ? title : undefined}>
        {#each [0.25, 0.5, 0.75] as g (g)}<line x1="0" x2={W} y1={H * g} y2={H * g} />{/each}
        {#each lines ?? [] as s, i (s.label)}<path d={path(s.points)} style="stroke:{s.color ?? COLORS[i]}" />{/each}
        {#if hot !== null}<line class="cur" x1={x(hot) * W} x2={x(hot) * W} y1="0" y2={H} />{/if}
      </svg></div>
    <div class="t-legend under"><ShortTags>{#each lines ?? [] as s, i (s.label)}{@const v = show(s)}<span><i style="background:{s.color ?? COLORS[i]}"></i>{#if s.obj}<Obj {...s.obj} />{:else}{s.label}{/if} {v != null ? fmt(v) : hot !== null ? '—' : ''}</span>{/each}</ShortTags><span class="mx">{#if hot !== null && at?.[hot]}{when(at[hot])}{:else}top {fmt(top)}{/if}</span></div>
  {/if}
</Tile>

<style>
  svg { width: 100%; height: 110px; display: block; }
  line { stroke: var(--row-line); stroke-width: 1; vector-effect: non-scaling-stroke; }
  line.cur { stroke: var(--mute); }
  path { fill: none; stroke-width: 2; vector-effect: non-scaling-stroke; }
  .graph { touch-action: pan-y; }
  .t-legend { display: flex; gap: 4px 12px; flex-wrap: wrap; font-size: var(--fs-sm); font-variant-numeric: tabular-nums; margin-bottom: 10px; }
  .t-legend.under { margin: 6px 0 0; }
  .t-legend i { display: inline-block; width: 10px; height: 3px; margin-right: 6px; vertical-align: 3px; }
  .t-legend i.sq { height: 10px; border-radius: 2px; vertical-align: -1px; }
  .mx { margin-left: auto; color: var(--mute); }
  select { background: var(--panel2); border: 1px solid var(--line); color: var(--text); border-radius: var(--r-sm); font: inherit; font-size: var(--fs-sm); padding: 2px 6px; }
  .plot { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 8px; font-size: var(--fs-sm); color: var(--mute); }
  .axis { display: flex; flex-direction: column; justify-content: space-between; text-align: right; margin: -8px 0; }
  .bars { height: 160px; display: flex; border-bottom: 1px solid var(--line); background: linear-gradient(var(--line), var(--line)) 0 0 / 100% 1px no-repeat, linear-gradient(var(--line), var(--line)) 0 50% / 100% 1px no-repeat; }
  .col { flex: 1 1 0; min-width: 0; height: 100%; padding: 0; border: 0; background: none; cursor: pointer; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; }
  .col:disabled { cursor: default; }
  .col.hot { background: var(--hover); }
  .col:focus-visible { outline: 2px solid var(--acc); }
  .col i { display: block; width: calc(100% - 2px); max-width: 24px; min-height: 2px; flex: none; box-shadow: inset 0 -1px var(--panel); }
  .col i:first-child { border-radius: 3px 3px 0 0; }
  .col i:last-child { box-shadow: none; }
  .ends { grid-column: 2; display: flex; justify-content: space-between; }
</style>
