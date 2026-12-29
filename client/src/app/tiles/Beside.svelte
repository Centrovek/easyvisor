<script lang="ts">
  // Tiles above each other in one column, beside a tall one.
  import type { Snippet } from 'svelte';
  import { KIND, flexOf, type Width } from './widths';
  import { provideSpot } from './widths.svelte';
  let { width = KIND.marks, children }: { width?: Width; children: Snippet } = $props();
  // the column has the width; the tiles in it only fill it
  provideSpot();
</script>

<div class="beside" style={flexOf(width)}>{@render children()}</div>

<style>
  .beside { display: flex; flex-direction: column; gap: var(--tile-gap); min-width: 0; max-width: 100%; box-sizing: border-box; }
</style>
