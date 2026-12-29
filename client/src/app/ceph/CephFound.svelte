<script lang="ts">
  // Ceph's disks (OSDs) while Ceph itself doesn't list them: what the nodes know
  // of them, so one that is stopped can still be started.
  import { ListTile } from '../tiles';
  import { extra } from './act';
  import { need } from '../../lib/rights.svelte';
  import type { Ceph } from '../../lib/ceph';
  import type { Found } from '../../lib/cephrules';
  import { osdPower } from '../../lib/cephforms';

  let { c, node, reload }: { c: Ceph; node?: string; reload: () => void } = $props();
  let busy = $state(-1);
  const rows = $derived(c.found.filter((o) => !node || o.host === node));
  async function start(o: Found) {
    if (busy >= 0) return;
    busy = o.id;
    try { await osdPower(o, 'start'); } finally { busy = -1; }
    reload();
  }
</script>

<ListTile title="Disks (OSDs)" id="osds found" rows={c.waiting && !rows.length ? null : rows} key={(o) => String(o.id)} sort="given" cols={[
  { label: 'Disk', get: (o) => [{ text: o.name, strong: true }, !!o.cls && { chip: o.cls.toUpperCase() }] },
  !node && { label: 'Node', get: (o) => ({ obj: { node: o.host } }) },
  { label: 'State', get: (o) => (busy === o.id ? { dot: 'u', text: 'working…' } : o.up === null ? { dot: 'o', text: 'not known' } : { dot: o.up ? '' : 'b', text: o.up ? 'running' : 'stopped' }), card: 'body' },
]} acts={(o) => !o.up && { label: o.name, extra: [extra('▶', 'Start', () => start(o), busy >= 0, need('Sys.Modify', '/'))] }}
  empty={{ title: "Couldn't find Ceph's disks", text: node ? 'This node gave no list of its disks either, or has none for Ceph.' : 'The nodes gave no list of their disks either.' }}
  foot={["Ceph doesn't answer for its disks, so this comes from the nodes. Starting one that already runs does no harm."]} />
