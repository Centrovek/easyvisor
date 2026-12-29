<script lang="ts">
  // Ceph's disks (OSDs) by node: how full, up or down, in use or not, and what
  // can be done with each.
  import { ListTile, NoticeTile } from '../tiles';
  import { extra } from './act';
  import { need, rootOnly } from '../../lib/rights.svelte';
  import type { Ceph } from '../../lib/ceph';
  import type { Osd } from '../../lib/cephrules';
  import { osdDetails, osdIn, osdOut, osdPower, removeOsd, scrub } from '../../lib/cephforms';
  import { decimal, size } from '../../lib/format';

  let { c, node, reload }: { c: Ceph; node?: string; reload: () => void } = $props();
  let busy = $state(-1);
  const hosts = $derived(c.hosts.filter((h) => h.osds.length && (!node || h.name === node)));
  const ver = (o: Osd) => String(o.version ?? '');
  const old = (o: Osd) => /^\d/.test(ver(o)) && !!c.node[o.host]?.ver && c.node[o.host].ver !== ver(o);
  const fill = (o: Osd) => Math.round(Number(o.percent_used) || 0);
  async function go(o: Osd, f: () => unknown) {
    if (busy >= 0) return;
    busy = o.id;
    try { await f(); } finally { busy = -1; }
    reload();
  }
  const act = (o: Osd, icon: string, title: string, f: () => unknown, no = need('Sys.Modify', '/')) => extra(icon, title, () => go(o, f), busy >= 0, no);
</script>

{#each hosts as h (h.name)}
  <ListTile delMany={false} title={node ? 'Disks (OSDs)' : { obj: { node: h.name } }} id="osds {h.name}" rows={h.osds} key={(o) => String(o.id)} cols={[
    { label: 'Disk', get: (o) => [{ text: o.name, strong: true }, { chip: String(o.device_class ?? '').toUpperCase() || 'unknown' }] },
    { label: 'State', get: (o) => (busy === o.id ? { dot: 'u', text: 'working…' } : [{ dot: o.up && o.isIn ? '' : o.up ? 'w' : 'b', text: `${o.up ? 'running' : 'stopped'}${o.isIn ? '' : ', out'}` }, old(o) && { chip: 'restart to update', title: `It still runs ${ver(o)}; ${c.node[o.host].ver} is installed` }]) },
    { label: 'Used', get: (o) => [`${size(o.bytes_used)} / ${size(o.total_space)}`, { bar: { value: Math.min(100, fill(o)), max: 100, warn: 75, bad: 85 } }], sort: fill, card: 'body' },
    { label: 'Placement groups', get: (o) => o.pgs, adv: true },
    { label: 'Weight', get: (o) => `${decimal(Number(o.crush_weight ?? 0), 2, 2)}${Number(o.reweight ?? 1) !== 1 ? ` × ${decimal(Number(o.reweight), 2, 2)}` : ''}`, adv: true },
    { label: 'Delay', get: (o) => `${o.commit_latency_ms ?? '—'} / ${o.apply_latency_ms ?? '—'} ms`, adv: true },
    { label: 'Version', get: ver, adv: true },
  ]} acts={(o) => ({ label: o.name, extra: [
    act(o, 'ⓘ', 'Details', () => osdDetails(o), ''),
    ...(o.up ? [act(o, '✓', 'Check data', () => scrub(o)), act(o, '⟳', 'Restart', () => osdPower(o, 'restart')), act(o, '■', 'Stop', () => osdPower(o, 'stop'))] : [act(o, '▶', 'Start', () => osdPower(o, 'start'))]),
    o.isIn ? act(o, '⏏', 'Take out', () => osdOut(o)) : act(o, '⤓', 'Put in', () => osdIn(o))],
    del: () => go(o, () => removeOsd(o)), noDel: busy >= 0 ? 'Wait until the running action is done' : rootOnly() })} />
{:else}<NoticeTile title={node ? 'No disks on this node' : 'No disks'} text="Ceph keeps data on whole disks that you give it. Each one becomes an OSD." />{/each}
{#if hosts.length}<NoticeTile text="To replace or retire a disk: take it out, wait until Ceph has copied its data, then remove it." />{/if}
