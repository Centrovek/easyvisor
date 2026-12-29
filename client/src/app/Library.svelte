<script lang="ts">
  // The panel beside a page that is being arranged: the tiles that can be added.
  import { below } from '../lib/fit.svelte';
  import type { Info } from './widgets';
  let { groups, used = [], add, close }: { groups: { h?: string; tiles: Record<string, Info> }[]; /** those that can only be there once, and are */ used?: string[]; add: (k: string) => void; close: () => void } = $props();
  let q = $state('');
  let box = $state<HTMLInputElement>();
  $effect(() => box?.focus());
  const found = $derived(groups.map((g) => ({ h: g.h, tiles: Object.entries(g.tiles).filter(([, w]) => `${w.t} ${w.d}`.toLowerCase().includes(q.trim().toLowerCase())) })).filter((g) => g.tiles.length));
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) close(); }} />
<aside class="lib on" style="bottom:{below()}px" aria-label="Add a tile">
  <div class="libhead"><b>Add a tile</b><span class="sp"></span><button class="btn g" onclick={close}>Close</button></div>
  <input type="search" placeholder="Search…" aria-label="Search tiles" bind:value={q} bind:this={box} />
  {#each found as g, i (i)}
    {#if g.h}<h6>{g.h}</h6>{/if}
    {#each g.tiles as [k, w] (k)}
      <div class="li" class:used={used.includes(k)}><span><b>{w.t}</b><small>{w.d}</small></span>{#if used.includes(k)}<small>added</small>{:else}<button class="btn g" aria-label="Add {w.t}" onclick={() => add(k)}>Add</button>{/if}</div>
    {/each}
  {:else}<p>Nothing matches.</p>{/each}
</aside>

<style>
  /* the page makes room, so its buttons stay in reach */
  @media (min-width: 900px) { :global(main:has(~ .lib, .lib)) { padding-right: 366px; } }
  .sp { flex: 1; }
  input { width: 100%; box-sizing: border-box; height: 32px; margin-bottom: 10px; background: var(--panel2); border: 1px solid var(--line); color: var(--text); border-radius: var(--r-sm); padding: 0 10px; font: inherit; }
  h6 { margin: 14px 0 6px; font-size: var(--fs-sm); font-weight: 600; color: var(--mute); }
  p { color: var(--mute); }
</style>
