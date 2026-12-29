<script lang="ts">
  // The top bar: links to the Hypervisors, VMs and Containers dashboards,
  // search, and your own menu.
  import { route, nav } from './router.svelte';
  import Find from './Find.svelte';
  import UserMenu from './UserMenu.svelte';
  import { phone } from '../lib/phone.svelte';
  import { appIcon, ICONS } from '../lib/appicon.svelte';

  let { user, onClose }: { user: string; onClose?: () => void } = $props();
  const LINKS = [['dash', 'Hypervisors'], ['vms', 'VMs'], ['cts', 'Containers']];
</script>

<header>
  <div class="logo"><img src={ICONS[appIcon.name]} alt="" />Easyvisor</div>
  {#each phone.on ? [] : LINKS as [path, label] (path)}
    <a class="tl" class:on={route.path === path} href="#/{path}" onclick={nav(path)}>{label}</a>
  {/each}
  <span class="sp"></span>
  {#if user}<Find /><UserMenu {user} />{/if}
  {#if onClose}<button class="btn g" style="margin-left:8px" onclick={onClose} title="Back to the standard Proxmox page">Standard view</button>{/if}
</header>

<style>
  .tl { color: var(--mute); text-decoration: none; padding: 6px 10px; border-radius: 6px; font-size: 13px; }
  .tl:hover { color: var(--text); background: var(--panel2); }
  .tl.on { color: var(--text); background: var(--panel2); }
</style>
