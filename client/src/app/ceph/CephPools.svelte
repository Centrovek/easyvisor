<script lang="ts">
  // Pools (guest disks) and file systems (CephFS).
  import { ListTile, joined } from '../tiles';
  import { need } from '../../lib/rights.svelte';
  import type { Ceph } from '../../lib/ceph';
  import { appOf, isEc } from '../../lib/cephrules';
  import { addFs, addPool, editPool, removeFs, removePool } from '../../lib/cephforms';
  import { size } from '../../lib/format';

  let { c }: { c: Ceph } = $props();
  const USE: Record<string, string> = { rbd: 'Guest disks', cephfs: 'CephFS', rgw: 'Object storage', mgr: 'Ceph itself', '.mgr': 'Ceph itself' };
  const SCALE: Record<string, string> = { on: 'automatic', warn: 'warns only', off: 'by hand' };
  const own = (p: any) => String(p.pool_name).startsWith('.');
  const pools = $derived([...c.pools].sort((a, b) => Number(own(a)) - Number(own(b)) || String(a.pool_name).localeCompare(String(b.pool_name))));
  const fill = (p: any) => Math.round((Number(p.percent_used) || 0) * 100);
  const want = (p: any) => Number(p.pg_num_final ?? p.pg_num);
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', '/'));
</script>

<ListTile title="Pools" delMany={false} rows={pools} key={(p) => p.pool_name} sort="given" buttons={[{ label: '+ Pool', run: () => addPool(c), no }]} off={own} cols={[
  { label: 'Pool', get: (p) => ({ text: p.pool_name, strong: true }) },
  { label: 'Used for', get: (p) => appOf(p).map((a) => USE[a] ?? a).join(', ') },
  { label: 'Protection', get: (p) => [isEc(p) ? 'Erasure coding' : `${p.size} copies, runs with ${p.min_size}`, !isEc(p) && p.min_size < 2 && !own(p) && { chip: 'risky', title: 'Writing with one copy left can lose data' }] },
  { label: 'Used', get: (p) => [size(p.bytes_used), { bar: { value: Math.min(100, fill(p)), max: 100, warn: 75, bad: 85 } }], sort: (p) => p.bytes_used ?? 0, card: 'body' },
  { label: 'Placement groups', get: (p) => [want(p) !== Number(p.pg_num) ? `${p.pg_num} (going to ${want(p)})` : p.pg_num, '·', SCALE[String(p.pg_autoscale_mode)] ?? '—'], adv: true },
  { label: 'Rule', get: (p) => p.crush_rule_name, adv: true },
]} acts={(p) => !own(p) && { no, label: p.pool_name, edit: () => editPool(p, c), del: () => removePool(p) }}
  empty={{ title: c.unread.includes('pools') ? c.waiting ? 'Waiting for Ceph…' : "Couldn't read the pools" : 'No pools yet' }} foot={['Used counts every copy.']} />
<ListTile title="File systems (CephFS)" delMany={false} rows={c.fs} key={(f) => f.name} pick={false} buttons={[{ label: '+ File system', run: () => addFs(c), no }]} cols={[
  { label: 'Name', get: (f) => ({ text: f.name, strong: true }) },
  { label: 'Served by', get: (f) => { const by = c.svcs.filter((s) => s.kind === 'mds' && s.active && (s.fs === f.name || c.fs.length === 1)); return by.length ? joined(by.map((s) => ({ obj: { node: s.host } }))) : { dot: 'b', text: "nothing, so it can't be reached" }; } },
  { label: 'Pools', get: (f) => `${f.data_pool} · ${f.metadata_pool}`, adv: true },
]} acts={(f) => ({ no, label: f.name, del: () => removeFs(f) })}
  empty={{ title: c.unread.includes('file systems') ? c.waiting ? 'Waiting for Ceph…' : "Couldn't read the file systems" : 'No file systems', text: 'A CephFS is a shared folder for ISOs, templates and backups. It needs a metadata server.' }} />
