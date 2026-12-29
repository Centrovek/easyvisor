<script lang="ts">
  // One tag as a theme that isn't in use yet would draw it (the theme editor).
  import Obj from './Obj.svelte';
  import { tagsHere } from '../lib/tags.svelte';
  import type { Res } from '../lib/cluster.svelte';
  let { r, tokens, among, beside = [] }: { r: Res; tokens: Record<string, string>; among: Res[]; beside?: ('cpu')[] } = $props();
  // svelte-ignore state_referenced_locally
  tagsHere({ tokens: () => tokens, among, beside: () => beside });
</script>

<Obj {r} />
