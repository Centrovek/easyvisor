<script lang="ts">
  // Search the whole cluster from any page. "/" jumps here.
  import Obj from './Obj.svelte';
  import { go, route } from './router.svelte';
  import { cluster } from '../lib/cluster.svelte';
  import { search, type Hit } from '../lib/find';

  let q = $state('');
  let open = $state(false);
  let at = $state(0);
  let input = $state<HTMLInputElement>();
  const hits = $derived(open ? search(cluster.resources, q) : []);
  $effect(() => { void q; at = 0; });
  $effect(() => { void route.path; open = false; });

  function pick(h: Hit) { q = ''; open = false; input?.blur(); go(h.path); }
  function key(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (hits.length) at = (at + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; }
    else if (e.key === 'Enter' && hits[at]) { e.preventDefault(); pick(hits[at]); }
    else if (e.key === 'Escape') { q = ''; open = false; input?.blur(); }
  }
  function slash(e: KeyboardEvent) {
    const t = e.composedPath()[0] as HTMLElement;
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT|IFRAME)$/.test(t?.tagName) || t?.isContentEditable) return;
    if (!input || (input.getRootNode() as ParentNode).querySelector('dialog[open]')) return;
    e.preventDefault(); input.focus();
  }
</script>

<svelte:window onkeydown={slash} />
<div class="find" onfocusout={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) open = false; }}>
  <input bind:this={input} type="search" placeholder="Search the cluster" aria-label="Search the cluster" title="Press / to search" role="combobox" aria-expanded={open && !!q.trim()} aria-controls="findhits" autocomplete="off" bind:value={q} oninput={() => (open = true)} onfocus={() => (open = true)} onkeydown={key} />
  {#if open && q.trim()}<div class="hits" id="findhits" role="listbox" tabindex="-1" onmousedown={(e) => e.preventDefault()}>
    {#each hits as h, i (h.path + h.label)}<button role="option" aria-selected={i === at} class:on={i === at} onclick={() => pick(h)}><span>{#if h.r.type === 'node' || h.r.vmid}<Obj r={h.r} />{:else}{h.label}{/if}</span><small>{h.what}</small></button>
    {:else}<div class="none">Nothing found</div>{/each}</div>{/if}
</div>

<style>
  .find { position: relative; margin-left: 10px; flex: 0 1 220px; min-width: 44px; }
  input { width: 100%; height: 30px; padding: 0 10px; background: var(--panel2); border: 1px solid var(--line); border-radius: var(--r-sm); color: var(--text); font: inherit; font-size: 13px; }
  :global(.ev-root.phone) .find { flex: 1; }
  :global(.ev-root.phone) .hits { position: fixed; top: 50px; left: 8px; right: 8px; width: auto; max-width: none; max-height: 60vh; overflow: auto; }
  .hits { position: absolute; top: 36px; right: 0; width: 340px; max-width: 90vw; background: var(--panel); border: 1px solid var(--line); border-radius: var(--r); box-shadow: 0 12px 40px var(--shadow); padding: 4px; z-index: 50; }
  .hits button { display: flex; justify-content: space-between; align-items: center; gap: 10px; width: 100%; padding: 7px 10px; background: none; border: 0; border-radius: var(--r-sm); color: inherit; font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
  .hits button.on, .hits button:hover { background: var(--panel2); }
  small, .none { color: var(--mute); }
  .none { padding: 8px 10px; font-size: 13px; }
</style>
