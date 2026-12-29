<script lang="ts">
  // The ⋯ of a tile that can also stand on a page of one's own: puts a copy there.
  import { mine, pathOf, type Pin } from '../lib/mypages.svelte';
  import { newPage, putOn } from '../lib/mypageforms';
  import { nav, route } from './router.svelte';
  let { pin }: { pin: Pin } = $props();
  let open = $state(false);
  let on = $state<string | null>(null);
  let el = $state<HTMLElement>();
  const show = () => { open = !open; on = null; };
  const added = $derived(mine.pages.find((p) => p.id === on));
  // composedPath: in the extension everything is inside a shadow root
  const away = (e: PointerEvent) => { if (open && el && !e.composedPath().includes(el)) open = false; };
  const key = (e: KeyboardEvent) => { if (open && e.key === 'Escape') { e.preventDefault(); open = false; el?.querySelector('button')?.focus(); } };
</script>

<svelte:window onpointerdown={away} onkeydown={key} />
<span class="add" bind:this={el}>
  <button class="dots" title="Add this tile to a page of yours" aria-label="Add this tile to a page of yours" aria-expanded={open} onclick={(e) => { e.stopPropagation(); show(); }}>⋯</button>
  {#if open}<div class="pop">
    {#if added}<p role="status">Added to {added.name}.</p><a href="#/{pathOf(added)}" onclick={(e) => { open = false; nav(pathOf(added))(e); }}>Open the page</a>
    {:else}<p>Add this tile to</p>
      {#each mine.pages.filter((p) => pathOf(p) !== route.path) as p (p.id)}<button onclick={() => { putOn(p.id, pin); on = p.id; }}>{p.name}</button>{/each}
      <button onclick={() => { open = false; newPage(pin); }}>A new page…</button>
    {/if}
  </div>{/if}
</span>

<style>
  .add { position: relative; display: inline-flex; }
  .dots { background: none; border: 1px solid transparent; color: var(--mute); border-radius: var(--r-sm); min-width: 24px; height: 24px; padding: 0 4px; font: inherit; cursor: pointer; }
  .dots:hover, .dots[aria-expanded=true] { border-color: var(--line); color: var(--text); background: var(--panel2); }
  .pop { position: absolute; right: 0; top: 100%; z-index: 5; margin-top: 4px; width: max-content; min-width: 170px; max-width: 260px; max-height: 300px; overflow: auto; padding: 6px; background: var(--panel2); border: 1px solid var(--line); border-radius: var(--r); box-shadow: 0 8px 24px rgb(0 0 0 / .35); }
  .pop p { margin: 4px 8px 6px; color: var(--mute); font-size: var(--fs-sm); }
  .pop button, .pop a { display: block; width: 100%; box-sizing: border-box; text-align: left; background: none; border: 0; color: var(--text); padding: 7px 8px; border-radius: var(--r-sm); font: inherit; cursor: pointer; overflow-wrap: anywhere; }
  .pop button:hover, .pop a:hover { background: var(--row-hover); }
</style>
