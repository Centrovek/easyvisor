<script lang="ts">
  // "● live" beside a page's title: green only while Proxmox really answers.
  import { cluster } from '../lib/cluster.svelte';
</script>

{#if cluster.failed}<span style="color:var(--warn)">● not updating</span>
{:else if !cluster.loaded}<span class="mute">○ connecting…</span>
{:else}<span style="color:var(--ok)">● live</span>{/if}
