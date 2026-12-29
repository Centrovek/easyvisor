<script lang="ts">
  // Clone…, and Turn into template… while the guest is off. A template gets
  // Create from it… instead, since that is all it can do.
  import { lock, need, needNew } from '../../../lib/rights.svelte';
  import type { Res } from '../../../lib/cluster.svelte';
  import { openClone, makeTemplate } from '../../../lib/clone';

  let { g }: { g: Res } = $props();
  let busy = $state(false);
  async function once(f: () => Promise<void>) {
    if (busy) return;
    busy = true;
    try { await f(); } finally { busy = false; }
  }
</script>

<button class={g.template ? 'btn' : 'btn g'} {...lock(need('VM.Clone', `/vms/${g.vmid}`) || needNew(), busy)} onclick={() => once(() => openClone(g))}>{g.template ? `Create ${g.type === 'lxc' ? 'container' : 'VM'} from it…` : 'Clone…'}</button>
{#if !g.template && g.status === 'stopped' && !g.lock}<button class="btn g" {...lock(need('VM.Allocate', `/vms/${g.vmid}`), busy)} onclick={() => once(() => makeTemplate(g))}>Turn into template…</button>{/if}
