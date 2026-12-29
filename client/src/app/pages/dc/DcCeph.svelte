<script lang="ts">
  // Ceph for the whole cluster: health and how much can safely be stored, its
  // disks, pools, services and settings. Setting it up starts here too.
  import { CustomTile, FactsTile, LanesTile, ListTile, MeterTile, NoticeTile, Page, StatsTile } from '../../tiles';
  import { need, rootOnly } from '../../../lib/rights.svelte';
  import CephSetup from '../../ceph/CephSetup.svelte';
  import CephFound from '../../ceph/CephFound.svelte';
  import CephOsds from '../../ceph/CephOsds.svelte';
  import CephPools from '../../ceph/CephPools.svelte';
  import CephServices from '../../ceph/CephServices.svelte';
  import CephSettings from '../../ceph/CephSettings.svelte';
  import { opt, PATIENCE } from '../../../lib/api';
  import { said } from '../../../lib/lang';
  import { live } from '../../../lib/guest.svelte';
  import { tagged } from '../../../lib/naming';
  import { cluster, nodes } from '../../../lib/cluster.svelte';
  import { size } from '../../../lib/format';
  import { mostCopies, readCeph, type Ceph } from '../../../lib/ceph';
  import { atLeast, isOn, rate } from '../../../lib/cephrules';
  import { addOsd, mute, unmute } from '../../../lib/cephforms';

  const TABS: [string, string][] = [['', 'Overview'], ['osds', 'Disks (OSDs)'], ['pools', 'Pools & files'], ['svcs', 'Services'], ['settings', 'Settings']];
  const KEY = 'ev_ceph_tab';
  let tab = $state(sessionStorage.getItem(KEY) ?? '');
  $effect(() => sessionStorage.setItem(KEY, tab));

  let c = $state.raw<Ceph | null>(null);
  let version = $state('');
  /** Muting and rolling restarts came with Proxmox VE 9.3. */
  const v93 = $derived(atLeast(version || '0', 9, 3));

  const health = $derived(c?.status?.health?.status ?? '');
  const checks = $derived(Object.entries(c?.status?.health?.checks ?? {}).map(([k, v]: [string, any]) => ({ k, sev: v.severity, muted: !!v.muted, msg: v.summary?.message ?? k, detail: ((v.detail ?? []) as any[]).map((d) => d.message).filter(Boolean) })).sort((a, b) => Number(a.muted) - Number(b.muted)));
  const pg = $derived(c?.status?.pgmap ?? {});
  const hosts = $derived((c?.hosts ?? []).filter((h) => h.osds.length));
  const osds = $derived(c?.osds ?? []);
  /** Ceph's own list of its disks is missing, or its pools are, so nothing can be worked out from them. */
  const noTree = $derived(!!c?.unread.includes('OSDs')), noPools = $derived(!!c?.unread.includes('pools'));
  /** [up, all], from Ceph's status when the list is missing. */
  const ups = $derived.by(() => { const m = c?.status?.osdmap?.osdmap ?? c?.status?.osdmap; return noTree && m?.num_osds != null ? [m.num_up_osds, m.num_osds] : [osds.filter((o) => o.up).length, osds.length]; });
  const lost = (k: string) => !!c?.unread.includes(k);
  const LOST = $derived(c?.waiting ? 'waiting for Ceph…' : "couldn't be read");
  // Usable space at the biggest replicated pool's size; "safe" keeps enough
  // free to re-replicate the largest host's data if it dies.
  const rep = $derived(c ? mostCopies(c) : 1);
  const raw = $derived(pg.bytes_total ?? 0);
  const used = $derived(pg.bytes_used ?? 0);
  const biggest = $derived(Math.max(0, ...hosts.map((h) => h.osds.reduce((a, o) => a + (o.total_space || 0), 0))));
  const safe = $derived(Math.max(0, (raw - biggest) * 0.85) / rep);
  const of = (k: string) => (c?.svcs ?? []).filter((s) => s.kind === k);
  const act = $derived(of('mgr').find((s) => s.active));
  const noOsd = $derived(nodes().filter((n) => !hosts.some((h) => h.name === n.node)));

  let loading = false;
  async function load() {
    if (loading) return;
    loading = true;
    const first = c === null;
    try { c = (await readCeph((part) => { if (first) c = part; })) ?? c; } finally { loading = false; }
  }
  $effect(() => { void cluster.loaded; return live(load); });
  $effect(() => { opt<any>('/version', PATIENCE).then((v) => { version = String(v?.version ?? v?.release ?? ''); }); });
</script>

<Page title="Ceph" tabs={c?.state === 'ok' ? TABS : []} bind:tab buttons={[c?.state === 'ok' && tab === 'osds' && !noTree && { label: '+ Disk', run: () => addOsd(c!), no: rootOnly(), look: 'main' }]}
  sub={c?.state === 'ok' ? { dot: health === 'HEALTH_OK' ? '' : health === 'HEALTH_WARN' ? 'w' : 'b', text: [health === 'HEALTH_OK' ? 'Healthy' : health === 'HEALTH_WARN' ? 'Warning' : 'Error', `${ups[0]} of ${ups[1]} OSDs up`, `${pg.num_pgs ?? 0} placement groups`, c.pgs.moving && `copying data (${c.pgs.moving} to go)`, isOn(c.flags, 'pause') && 'paused'].filter(Boolean).join(' · ') } : c?.state === 'down' && (c.svcs.length || c.unread.length || c.found.length) ? { dot: 'b', text: "Ceph isn't answering" } : ''}>
  {#if c === null}<CustomTile title="Ceph" loading />
  {:else if c.state === 'none'}<CephSetup {c} />
  {:else if c.state === 'error'}<CustomTile title="Ceph" what="Ceph" path={`/nodes/${c.via}/ceph/status`} error={`Couldn't read Ceph's state: ${c.error}`} />
  {:else if c.state === 'down'}
    {#if !c.svcs.length && !c.unread.length && !c.found.length}<NoticeTile kind="warn" title="Ceph has settings but no monitor" text="Add the first monitor to start it." />
    {:else}<NoticeTile kind="bad" text="Guests with disks on Ceph are frozen until it answers. More than half of the monitors must run and reach each other: check that their nodes are on and their network works, then start the ones that are stopped." />{/if}
    {#if c.unread.length}<NoticeTile kind="bad" title={`Couldn't read its ${c.unread.map(said).join(', ')}.`} text={c.error} />{/if}
    {#if !c.unread.length || c.svcs.length}<CephServices {c} reload={load} />{/if}
    {#if c.found.length || c.unread.length}<CephFound {c} reload={load} />{/if}
  {:else if tab === 'osds'}{#if noTree}<CephFound {c} reload={load} />{:else}<CephOsds {c} reload={load} />{/if}
  {:else if tab === 'pools'}<CephPools {c} />
  {:else if tab === 'svcs'}<CephServices {c} reload={load} />
  {:else if tab === 'settings'}<CephSettings {c} bulk={v93} />
  {:else}
    {#if c.unread.length}<NoticeTile kind="warn" title={c.waiting ? 'Ceph is slow to answer' : "Ceph doesn't answer everything"} text={c.waiting ? `Still waiting for its ${c.unread.map(said).join(', ')}.` : `Couldn't read its ${c.unread.map(said).join(', ')}. The rest of this page is up to date.`} />{/if}
    {#if noTree}<CephFound {c} reload={load} />{/if}
    <CephSetup {c} />
    {#if checks.length}<ListTile title="Needs a look" pick={false} rows={checks} key={(k) => k.k} sort="given" off={(k) => k.muted} openLabel={(k) => `Details of ${k.msg}`} cols={[
      { label: 'Problem', get: (k) => [{ dot: k.muted ? 'o' : k.sev === 'HEALTH_ERR' ? 'b' : 'w', text: tagged(k.msg) }, k.muted && { chip: 'muted' }] },
      { label: 'Code', get: (k) => k.k, mono: true, adv: true },
      v93 && { label: 'Do', get: (k) => (k.muted ? { text: 'Unmute', run: async () => { await unmute(k.k); load(); }, no: need('Sys.Modify', '/') } : { text: 'Mute…', run: () => mute(k.k, k.msg), no: need('Sys.Modify', '/') }) },
    ]}>{#snippet open(k)}<pre class="more">{k.detail.join('\n') || 'Ceph gives no details.'}</pre>{/snippet}</ListTile>{/if}
    <StatsTile title="Traffic" items={[
      { label: 'Reading', val: rate(pg.read_bytes_sec) }, { label: 'Writing', val: rate(pg.write_bytes_sec) }, { label: 'Reads per second', val: pg.read_op_per_sec ?? 0 }, { label: 'Writes per second', val: pg.write_op_per_sec ?? 0 },
      (!!pg.recovering_bytes_per_sec || !!c.pgs.moving) && { label: 'Copying between disks', val: rate(pg.recovering_bytes_per_sec) }]} />
    <MeterTile title="Capacity" pin={{ k: 'ceph' }} bars={[{ label: 'Used', value: used, max: raw, warn: 75, bad: 85, text: `${size(used)} of ${size(raw)}` }]} foot={[`Free: ${size(Math.max(0, raw - used))}, counting every copy.`]} />
    {#if !noTree && !noPools}<FactsTile title="Capacity planning" facts={[
      { label: 'Raw', val: size(raw) }, { label: 'Usable', help: `With ${rep} copies of everything`, val: size(raw / rep) }, { label: 'Stored', val: size(pg.data_bytes ?? used / rep) },
      { label: 'Safe to fill to', help: 'To survive losing the biggest node', val: hosts.length > rep ? size(safe) : 'n/a' },
    ]} foot={[!!hosts.length && hosts.length <= rep && { tone: 'warn', text: `With ${hosts.length} node${hosts.length === 1 ? '' : 's'} holding OSDs and ${rep} copies, Ceph can't rebuild the copies while a node is down; it runs degraded until the node is back.` }]} />{/if}
    <FactsTile title="Services" facts={[
      { label: 'Monitors', val: lost('monitors') ? LOST : `${of('mon').filter((s) => s.active).length} of ${of('mon').length} in quorum` },
      { label: 'Manager', val: lost('managers') ? LOST : [act ? (nodes().some((n) => n.node === act.name) ? { obj: { node: act.name } } : act.name) : '—', act && { chip: 'active' }, !!of('mgr').filter((s) => s.up && !s.active).length && `+${of('mgr').filter((s) => s.up && !s.active).length} standby`] },
      !!c.fs.length && { label: 'Metadata servers', val: lost('metadata servers') ? LOST : `${of('mds').filter((s) => s.active).length} active, ${of('mds').filter((s) => s.up && !s.active).length} standby` },
      ...c.pools.map((p) => ({ label: `Pool ${p.pool_name}`, val: `${p.size}/${p.min_size} copies · ${p.pg_num} PGs`, adv: true })),
    ]} />
    {#if !noTree}<LanesTile title="OSD map" lanes={[
      ...hosts.map((h) => ({ name: h.name, obj: { node: h.name }, chips: h.osds.map((o) => ({ label: `${o.name} · ${size(o.total_space)} ${(o.device_class || '').toUpperCase()}`, dot: o.up && o.isIn ? '' as const : 'b' as const, state: 'plain' as const, bar: { value: Math.round(o.percent_used || 0), max: 100, warn: 75, bad: 85 } })) })),
      ...noOsd.map((n) => ({ name: n.node!, obj: { r: n }, chips: [], none: 'No OSD' })),
    ]} />{/if}
  {/if}
</Page>

<style>
  .more { margin: 0; max-height: 30vh; overflow: auto; white-space: pre-wrap; font: var(--fs-sm)/1.5 var(--font-mono); }
</style>
