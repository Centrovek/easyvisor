<script lang="ts">
  // The labelled buttons of a page or a tile.
  import { lock } from '../../lib/rights.svelte';
  import type { Btn } from './types';
  let { list, small = false }: { list: (Btn | null | undefined | false | '')[]; small?: boolean } = $props();
  const shown = $derived(list.filter((b): b is Btn => !!b));
</script>

{#each shown as b, i (i)}<button class="btn {b.look === 'main' ? '' : b.look === 'bad' ? 'r' : 'g'}" class:sm={small} {...lock(b.no ?? '', b.off, b.title)} onclick={(e) => { e.stopPropagation(); b.run(); }}>{b.label}</button>{' '}{/each}

<style>
  .sm { padding: 2px 10px; font-size: var(--fs-sm); white-space: nowrap; }
</style>
