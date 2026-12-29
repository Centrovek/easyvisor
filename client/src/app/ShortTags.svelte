<script lang="ts">
  // Where there is little room and the same tag stands in full close by (the way
  // to a page, the side menu, a graph's lines): tags keep to their name and kind.
  import type { Snippet } from 'svelte';
  import { shortTags } from '../lib/tags.svelte';
  let { children }: { children: Snippet } = $props();
  shortTags();
</script>

{@render children()}
