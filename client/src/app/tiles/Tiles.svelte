<script lang="ts">
  // The lines tiles sit in: as many beside each other as their smallest widths
  // allow, always across the whole page (widths.ts). It shares the height
  // down to the dock out over its tiles (heights.ts).
  import type { Snippet } from 'svelte';
  import { provideHeights } from './heights.svelte';
  import { below, vp } from '../../lib/fit.svelte';
  let { children }: { children: Snippet } = $props();
  const heights = provideHeights();
  let el = $state<HTMLElement>();
  $effect(() => { if (el) return heights.mount(el); });
  $effect(() => { void vp.h; void below(); heights.soon(); });
</script>

<div class="tiles" bind:this={el}>{@render children()}</div>

<style>
  .tiles { display: flex; flex-wrap: wrap; gap: var(--tile-gap); align-items: stretch; }
</style>
