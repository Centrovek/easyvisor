<script lang="ts">
  // A small usage bar, for list cells, chips, cards and meters. Its number goes
  // inside or beside it, as picked on the Appearance page.
  import type { BarOf } from './types';
  import { barPct, barTone } from './cell';
  import { barStyle } from '../../lib/barstyle.svelte';
  let { b, text, inside = barStyle.inside }: { b: BarOf; /** the number it stands for */ text?: string | number; inside?: boolean } = $props();
  const pct = $derived(barPct(b));
</script>

{#if text == null}<span class="ub alone" role="img" aria-label="{Math.round(pct)}%"><i class={barTone(b)} style="width:{pct}%"></i></span>
{:else if inside}
  <!-- the number twice, each clipped to its part: one colour reads on the fill, the other beside it -->
  <span class="ub in"><i class={barTone(b)} style="width:{pct}%"></i><span style="clip-path:inset(0 0 0 {pct}%)">{text}</span><span class="over {barTone(b)}" aria-hidden="true" style="clip-path:inset(0 {100 - pct}% 0 0)">{text}</span></span>
{:else}<span class="with"><span class="ub" aria-hidden="true"><i class={barTone(b)} style="width:{pct}%"></i></span><span class="n" class:long={String(text).length > 5}>{text}</span></span>{/if}

<style>
  .ub { display: block; height: 6px; min-width: 40px; background: var(--line); border-radius: var(--cell-r); overflow: hidden; }
  .alone { margin: 4px 0 2px; min-width: 60px; }
  .with { display: flex; align-items: center; gap: 8px; }
  .with .ub { flex: 1; }
  .n { min-width: 2.6em; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .n.long { min-width: 8.5em; }
  i { display: block; height: 100%; background: var(--acc); }
  i.w { background: var(--warn); }
  i.b { background: var(--bad); }
  .in { position: relative; background: color-mix(in srgb, var(--line) 85%, var(--panel)); height: 16px; min-width: 60px; font-size: 11px; line-height: 16px; text-align: center; white-space: nowrap; font-variant-numeric: tabular-nums; color: var(--text); }
  .in i { position: absolute; inset: 0 auto 0 0; }
  .in span { display: block; position: relative; padding: 0 6px; }
  .in .over { --fill: var(--acc); position: absolute; inset: 0; color: var(--bg); }
  .in .over.w { --fill: var(--warn); }
  .in .over.b { --fill: var(--bad); }
  /* black on a light fill, white on a dark one, whatever the theme's colours are */
  @supports (color: oklch(from red l 0 0)) {
    .in .over { color: oklch(from var(--fill) clamp(0, (0.62 - l) * 1000, 1) 0 0); }
  }
</style>
