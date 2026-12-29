<script lang="ts">
  // Changes that wait for the guest's next restart, each with a way to drop it.
  import { need } from '../../../lib/rights.svelte';
  import { ChangesTile } from '../../tiles';
  import { act } from '../../../lib/editors';
  import { write } from '../../../lib/api';
  import { base, guestAction, type Kind } from '../../../lib/guest.svelte';
  import type { Res } from '../../../lib/cluster.svelte';
  import type { Pending } from '../../../lib/pending';

  let { kind, g, items }: { kind: Kind; g: Res; items: Pending[] } = $props();
  const run = $derived(g.status === 'running');
  const no = $derived(need('VM.Config.Options|VM.Config.CPU|VM.Config.Memory|VM.Config.Disk|VM.Config.CDROM|VM.Config.HWType|VM.Config.Network|VM.Config.Cloudinit', `/vms/${g.vmid}`));
  let busy = $state(false);

  async function once(f: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    try { await f(); } finally { busy = false; }
  }
  const revert = (keys: string[]) => write('PUT', base(kind, g) + '/config', { revert: keys.join(',') });
  const one = (p: Pending) => once(() => act(`Revert ${p.label}`, () => revert([p.key]), false));
  const all = () => once(() => act(`Revert all ${items.length} changes?`, () => revert(items.map((p) => p.key)), true, 'The settings stay as they are now.'));
</script>

{#if items.length}
  <ChangesTile title={run ? 'Changes waiting for a restart' : 'Changes waiting for the next start'} heads={['Setting', 'Now', run ? 'After the restart' : 'After the start']}
    items={items.map((p) => ({ key: p.key, name: p.label, now: p.now, after: p.next, button: { label: 'Revert', run: () => one(p), no, off: busy } }))}
    buttons={[items.length > 1 && { label: 'Revert all…', run: all, no, off: busy }, run && { label: 'Restart now…', run: () => once(() => guestAction('reboot', kind, g)), no: need('VM.PowerMgmt', `/vms/${g.vmid}`), off: busy }]}
    foot={[run && kind === 'vm' && "Restart it from here, or shut it down and start it. A restart from inside the VM doesn't apply them."]} />
{/if}
