<script lang="ts">
  // A sentence in which the names of nodes and guests are tags (lib/naming.ts).
  import Obj from './Obj.svelte';
  import { untrack } from 'svelte';
  import { bitsOf } from '../lib/naming';
  import { route } from './router.svelte';
  let { text, about }: { text: string; /** the node or guest it is about, for a text that is only a word and this name */ about?: string } = $props();
  // worked out once: what the sentence was made of is only known for a while
  const bits = $derived.by(() => { const x = text; return untrack(() => bitsOf(x, undefined, /^(?:vm|ct)\/(\d+)/.exec(route.path)?.[1], about)); });
</script>

{#each bits as b, i (i)}{#if typeof b === 'string'}{b}{:else}<Obj r={b.r} label={b.label} id={b.id} />{/if}{/each}
