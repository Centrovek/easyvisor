<script lang="ts">
  // In place of something Proxmox refused to show, so it isn't mistaken for
  // "there is none". `path`: the API path (or paths) that was refused.
  // `no`: why, from need(…), for where Proxmox's refusal doesn't name the right or it leaves things out silently.
  import { deniedWhy } from '../lib/rights.svelte';
  let { what, path = [], no = '', card = false }: { what: string; path?: string | string[]; no?: string; card?: boolean } = $props();
  const reason = $derived(no || ([path].flat().map(deniedWhy).find(Boolean) ?? ''));
</script>

<div class="noacc" class:card role="note"><b>You may not see {what}</b><span>{reason}</span></div>

<style>
  .noacc { color: var(--mute); }
  .noacc b { display: block; color: var(--text); font-weight: 600; }
</style>
