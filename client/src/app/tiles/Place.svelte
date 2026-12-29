<script lang="ts">
  // One place in a page whose tiles people arrange themselves (dashboards): as
  // wide as the person chose, or as the tile in it needs.
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import { flexOf, type Width } from './widths';
  import { provideSpot } from './widths.svelte';
  let { width, children, ...rest }: HTMLAttributes<HTMLDivElement> & { /** the smallest width in pixels, 'row', or not set */ width?: Width; children: Snippet } = $props();
  const spot = provideSpot();
</script>

<div {...rest} style={flexOf(width ?? spot.need)}>{@render children()}</div>

<style>
  div { position: relative; display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; max-width: 100%; box-sizing: border-box; }
</style>
