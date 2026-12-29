<script lang="ts">
  // The main links on a phone, within reach of a thumb. Menu slides in the side
  // menu, which has every page of the datacenter, node or guest you are looking at.
  import { route, nav } from './router.svelte';
  import { phone } from '../lib/phone.svelte';
  const LINKS = [['dash', 'Hypervisors', 'M3 4h18v6H3zM3 14h18v6H3zM7 7h.01M7 17h.01'], ['vms', 'VMs', 'M3 4h18v12H3zM8 20h8M12 16v4'], ['cts', 'Containers', 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9'], ['tasks', 'Tasks', 'M4 6l1.5 1.5L8 5M4 13l1.5 1.5L8 12M11 6.5h9M11 13.5h9M5 20h15']];
</script>

<div class="bnav" role="navigation" aria-label="Main pages">
  {#each LINKS as [path, label, icon] (path)}
    <a href="#/{path}" class:on={route.path === path} aria-current={route.path === path ? 'page' : undefined} onclick={(e) => { phone.menu = false; nav(path)(e); }}>{@render pic(icon)}{label}</a>
  {/each}
  <button class:on={phone.menu} aria-expanded={phone.menu} onclick={() => (phone.menu = !phone.menu)}>{@render pic('M4 6h16M4 12h16M4 18h16')}Menu</button>
</div>

{#snippet pic(d: string)}<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path {d} /></svg>{/snippet}

<style>
  .bnav { position: fixed; left: 0; right: 0; bottom: 0; height: var(--bnav-h); z-index: 42; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); background: var(--panel); border-top: 1px solid var(--line); }
  .bnav > * { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; padding: 0; background: none; border: 0; color: var(--mute); font: inherit; font-size: 11px; text-decoration: none; cursor: pointer; min-width: 0; }
  .bnav > .on { color: var(--acc); }
</style>
