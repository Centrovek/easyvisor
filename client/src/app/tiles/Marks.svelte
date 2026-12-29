<script lang="ts">
  // Lines with a mark each: what is done, wrong, or still to come.
  import Named from '../Named.svelte';
  import MarkIcon from './MarkIcon.svelte';
  import type { Mark } from './types';
  let { list }: { list: Mark[] } = $props();
</script>

<ul>{#each list as m, i (i)}<li class="k-{m.k}" aria-current={m.k === 'run' ? 'step' : undefined}><MarkIcon k={m.k} /><span class="tx"><Named text={m.text} />{#if m.note}<small><Named text={m.note} /></small>{/if}</span>{#if m.right}<span class="rt">{m.right}</span>{/if}</li>{/each}</ul>

<style>
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; gap: 12px; align-items: flex-start; padding: 9px 0; border-top: 1px solid var(--line); }
  li.k-wait .tx { color: var(--mute); }
  .tx { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  small { display: block; color: var(--mute); font-size: 13px; }
  .rt { color: var(--mute); font-size: 13px; white-space: nowrap; }
</style>
