<script lang="ts">
  // Tiles inside an opened row or under a tile's own content: no frame of their
  // own, and they take the room they need instead of a share of the page.
  import type { Snippet } from 'svelte';
  import { noHeights } from './heights.svelte';
  import { noSpot } from './widths.svelte';
  let { children }: { children: Snippet } = $props();
  noHeights();
  noSpot();
</script>

<div class="within">{@render children()}</div>

<style>
  .within { display: grid; gap: 12px; }
  .within > :global(.tile) { background: none; border: 0; padding: 0; grid-column: 1 / -1; }
</style>
