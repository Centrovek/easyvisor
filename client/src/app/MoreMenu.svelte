<script lang="ts">
  // "⋯": what is seldom needed on a page.
  let { label, items }: { label: string; items: { label: string; run: () => void; no?: string }[] } = $props();
  let open = $state(false);
  let box = $state<HTMLElement>();
</script>

<svelte:window onkeydown={(e) => { if (open && e.key === 'Escape') open = false; }} onclick={(e) => { if (open && box && !e.composedPath().includes(box)) open = false; }} />
<div class="mm" bind:this={box} onfocusout={(e) => { if (e.relatedTarget && !box?.contains(e.relatedTarget as Node)) open = false; }}>
  <button class="btn g dots" aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} onclick={() => (open = !open)}>⋯</button>
  {#if open}<div class="menu" role="menu" tabindex="-1">{#each items as i (i.label)}<button role="menuitem" disabled={!!i.no} title={i.no || undefined} onclick={() => { open = false; i.run(); }}>{i.label}</button>{/each}</div>{/if}
</div>

<style>
  .mm { position: relative; }
  .dots { font-size: 18px; line-height: 1; min-width: 40px; min-height: 34px; }
  .menu { position: absolute; right: 0; top: 40px; min-width: 220px; background: var(--panel); border: 1px solid var(--line); border-radius: var(--r); box-shadow: 0 12px 40px var(--shadow); padding: 4px; z-index: 50; }
  .menu button { display: block; width: 100%; padding: 9px 12px; background: none; border: 0; border-radius: var(--r-sm); color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .menu button:hover:not(:disabled) { background: var(--panel2); }
  .menu button:disabled { opacity: .5; cursor: default; }
</style>
