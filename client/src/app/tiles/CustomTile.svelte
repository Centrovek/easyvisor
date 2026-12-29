<script lang="ts">
  // The escape hatch: a tile frame around anything. Say in a comment where it's
  // used why none of the other types fit.
  import Tile from './Tile.svelte';
  import type { Snippet } from 'svelte';
  import type { Empty, Frame } from './types';
  let { summary = '', loading = false, empty = null, actions, children, ...frame }: Frame & { summary?: string; loading?: boolean; empty?: Empty | null; actions?: Snippet; children?: Snippet } = $props();
</script>

<Tile {...frame} {summary} {loading} {empty} {actions} kind="custom">{@render children?.()}</Tile>
