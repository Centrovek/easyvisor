<script lang="ts">
  // One tile of a dashboard or of a page people made themselves (widgets.ts has
  // their names). A dashboard gives `kind`; a page of one's own gives `own`,
  // with the guests, columns and texts chosen there.
  import { denied, need } from '../lib/rights.svelte';
  import { CustomTile, FactsTile, joined, ListTile, MeterTile, StatsTile, TextTile, type Cell } from './tiles';
  import { type Res } from '../lib/cluster.svelte';
  import { openTaskLog } from '../lib/logview.svelte';
  import LiveChart from './LiveChart.svelte';
  import { feed, stats } from '../lib/livefeed.svelte';
  import type { Counter } from '../lib/livestats';
  import { freeOf } from '../lib/storagefree.svelte';
  import { FULL, VERY_FULL, kindName } from '../lib/storageview';
  import { guestCols, guestPage, nodeCols, taskCols } from './columns';
  import { guestMany, power } from '../lib/powermany';
  import { backupAll } from '../lib/backupall';
  import { ago, pct, ROUTINE, size } from '../lib/format';
  import { LOST, type Overview, type Task } from '../lib/overview.svelte';
  import { chosen, type Doing, type MyTile, type Pin, type Which } from '../lib/mypages.svelte';
  import { doingName, FIRST_COLUMNS, keyOfStore } from '../lib/mypageforms';
  import { dashTiles, ownTiles, TITLE, type Dash } from './widgets';

  let { o, k, kind = 'hv', own, which, note = true, onEdit }: { o: Overview; k: string; kind?: Dash; own?: MyTile; /** the guests it is about, on a page of one's own */ which?: Which; /** a live graph says why there is no past */ note?: boolean; /** for a note: write in it */ onEdit?: () => void } = $props();
  const GT = $derived<'qemu' | 'lxc' | null>(kind === 'vm' ? 'qemu' : kind === 'ct' ? 'lxc' : null);
  const ONE = $derived(kind === 'vm' ? 'VM' : 'container');
  const name = $derived(own?.title || (own ? ownTiles : dashTiles(kind))[k]?.t || '');
  const some = $derived(!!which && which.by !== 'all');
  /** What it takes to make this tile again on another page. */
  const pin = $derived.by((): Pin => { if (!own) return { k, ...(kind === 'hv' ? {} : { of: kind }) }; const { id: _, ...t } = own; return { ...t, which }; });
  const frame = $derived({ pin });

  const mine = $derived(o.guests.filter((g) => (!GT || g.type === GT) && chosen(which, g)));
  const tpls = $derived(o.templates.filter((g) => (!GT || g.type === GT) && chosen(which, g)));
  const ids = $derived(new Set([...mine, ...tpls].map((g) => String(g.vmid))));
  const about = (t: Task) => (!GT || o.taskKind(t) === GT) && (!some || ids.has(String(t.id)));
  const running = $derived(mine.filter((g) => g.status === 'running'));
  const silent = $derived(mine.filter((g) => g.status === 'unknown').length);

  const problems = $derived(k === 'attention' ? o.attention(about).filter((a) => a.k === 'all' || (a.k === GT || !GT) && (!some || !!a.vmid && ids.has(a.vmid))) : []);
  const critical = $derived(problems.filter((a) => a.sev === 'b').length);
  const recent = $derived(k === 'tasks' ? o.tasks.filter((t) => !ROUTINE.has(t.type) && about(t)).sort((a, b) => b.starttime - a.starttime).slice(0, 50) : []);
  const noTasks = $derived(need('Sys.Audit', '/nodes')), lostTasks = $derived(o.missed.includes('the tasks'));
  const bare = $derived(mine.filter((g) => !o.backedUp.has(String(g.vmid))));
  const stores = $derived(o.stores.filter((s) => !own?.stores || own.stores.includes(keyOfStore(s))));
  const inHa = (g: Res) => o.haSids.includes(`${g.type === 'qemu' ? 'vm' : 'ct'}:${g.vmid}`);

  // the VMs and Containers dashboards, with a saved "Show stopped"
  const SKEY = $derived(`ev_show_stopped_${kind}`);
  // svelte-ignore state_referenced_locally
  let showStopped = $state(localStorage[SKEY] === '1');
  $effect(() => { if (k === 'glist' && !own) try { localStorage[SKEY] = showStopped ? '1' : '0'; } catch { /* private windows may refuse */ } });
  let showTpl = $state(false);
  const listed = $derived(own ? mine : (showTpl ? tpls : mine).filter((g) => showTpl || showStopped || g.status === 'running'));

  /** Traffic both ways, in bytes per second. */
  const both = (g: Res, a: Counter, b: Counter) => { void feed.tick; const x = stats.rateNow(g.id, a), y = stats.rateNow(g.id, b); return x == null && y == null ? null : (x ?? 0) + (y ?? 0); };
  const flow = (label: string, a: Counter, b: Counter) => ({ label, get: (g: Res): Cell => { const n = both(g, a, b); return n != null && `${size(n)}/s`; }, sort: (g: Res) => both(g, a, b) ?? -1, hideNarrow: true });
  const net = flow('Network', 'netin', 'netout'), io = flow('Disk', 'diskread', 'diskwrite');
  const saved = { label: 'Last backup', get: (g: Res): Cell => { const t = o.backups.get(String(g.vmid)); return t ? ago(t) : { text: noTasks ? 'No access' : 'none lately', tone: 'mute' }; }, sort: (g: Res) => o.backups.get(String(g.vmid)) ?? 0 };
  const cols = $derived((own?.cols ?? FIRST_COLUMNS).map((c) => (c === 'net' ? net : c === 'io' ? io : c === 'backup' ? saved : c === 'tags' ? ['tags', { adv: false }] as ['tags', object] : (c as 'cpu'))));

  // ---- buttons for the chosen guests
  let doing = $state('');
  const RIGHT = { start: 'VM.PowerMgmt', shutdown: 'VM.PowerMgmt', reboot: 'VM.PowerMgmt', backup: 'VM.Backup' };
  const may = (d: Doing) => mine.filter((g) => !need(RIGHT[d], `/vms/${g.vmid}`));
  async function run(d: Doing) {
    if (d === 'backup') return backupAll(mine);
    try { await power(may(d), d, (t) => (doing = t)); } finally { doing = ''; }
  }
</script>

{#snippet switches()}
  <label class="sw"><input type="checkbox" bind:checked={showStopped} /><span></span>Show stopped</label>
  {#if tpls.length || showTpl}<label class="sw"><input type="checkbox" bind:checked={showTpl} /><span></span>Templates</label>{/if}
{/snippet}

{#if k === 'attention'}
  <ListTile {...frame} title={name} pick={false} sort="given" search={0} rows={problems} key={(a) => String(problems.indexOf(a))} onRow={(a) => a.run?.()} summary={problems.length ? (critical ? `${problems.length} to look at, ${critical} critical` : `${problems.length} to look at`) : ''}
    cols={[{ label: '', dot: (a) => a.sev, hang: true, get: (a) => [a.title, !!a.detail && { br: true, tone: 'mute', text: a.detail }] }, { label: '', right: true, says: 'node', get: (a) => (o.nodes.some((n) => n.node === a.where) ? { obj: { node: a.where } } : a.where) }]}
    empty={o.missed.length ? { title: 'Nothing found so far', text: `Not checked, because it couldn't be read just now: ${o.missed.join(', ')}.` } : o.unchecked.length ? { title: 'Nothing found in what you may see', text: `Not checked, because you may not see it: ${o.unchecked.join(', ')}.` } : { title: 'Nothing needs attention', text: 'Every check passed.' }} />
{:else if k === 'dcstatus'}
  <StatsTile {...frame} title={name} items={[
    { label: 'Quorum', dot: !o.statusOk ? 'o' : o.quorate ? '' : 'b', val: !o.statusOk ? (denied('/cluster/status') ? 'No access' : LOST) : o.quorate ? `${o.nodes.filter((n) => n.status !== 'offline').length} of ${o.nodes.length} nodes` : 'lost' },
    { label: 'HA', dot: denied('/cluster/ha/status/current') || o.missed.includes('HA') ? 'o' : o.haBad.length ? 'b' : '', val: denied('/cluster/ha/status/current') ? 'No access' : o.haSids.length ? `${o.haSids.length - o.haBad.length} of ${o.haSids.length} ok` : o.missed.includes('HA') ? LOST : 'not used' },
    { label: 'Ceph', dot: !o.ceph ? (denied('/cluster/ceph/status') || o.missed.includes('Ceph') ? 'o' : '') : o.ceph.health?.status === 'HEALTH_OK' ? '' : o.ceph.health?.status === 'HEALTH_WARN' ? 'w' : 'b', val: !o.ceph ? (denied('/cluster/ceph/status') ? 'No access' : o.missed.includes('Ceph') ? LOST : 'not installed') : o.ceph.health?.status === 'HEALTH_OK' ? 'Healthy' : o.ceph.health?.status === 'HEALTH_WARN' ? 'Warning' : 'Error' },
    { label: 'Failed tasks (24 h)', dot: o.failed24 ? 'b' : lostTasks ? 'o' : '', val: lostTasks ? LOST : o.failed24 ? `${o.failed24} failed` : noTasks ? 'none of yours' : 'none' },
    { label: 'Guests', dot: '', val: `${o.guests.filter((g) => g.status === 'running').length} running` },
    { label: 'Proxmox VE', dot: '', val: o.version || '—' }]} />
{:else if k === 'nodes'}
  <ListTile {...frame} title={name} rows={o.nodes} key={(n) => n.id} onRow="node/{'{node}'}" cols={nodeCols('name', 'cpu', 'memory', 'guests', 'uptime')} />
{:else if k === 'guests'}
  <FactsTile {...frame} title={name} chip={{ text: mine.length }} facts={[
    { label: 'Running', dot: '', val: running.length }, { label: 'Stopped', dot: 'o', val: mine.length - running.length - silent }, !!silent && { label: 'State unknown', dot: 'x', val: silent },
    { label: 'VMs', val: mine.filter((g) => g.type === 'qemu').length }, { label: 'Containers', val: mine.filter((g) => g.type === 'lxc').length }]} />
{:else if k === 'ceph'}
  <MeterTile {...frame} title={name} what="Ceph" path="/cluster/ceph/status" bars={o.ceph?.pgmap ? [{ label: 'Used (raw)', value: o.ceph.pgmap.bytes_used, max: o.ceph.pgmap.bytes_total, warn: 75, bad: 85, text: `${size(o.ceph.pgmap.bytes_used)} of ${size(o.ceph.pgmap.bytes_total)}` }] : []}
    empty={{ title: 'Ceph is not installed' }} foot={o.ceph?.pgmap ? [`Placement groups: ${o.ceph.pgmap.num_pgs}`, 'Raw space counts every copy; usable space is shown on the Ceph page.'] : []} />
{:else if k === 'storage'}
  <ListTile {...frame} title={name} pick={false} summary="" sort="given" search={0} rows={stores} key={(s) => s.storage + (s.node ?? '')} link={(s) => `storage/${s.storage}`} cols={[
    { label: 'Storage', get: (s) => [{ dot: !s.up ? 'b' : s.lost.length ? 'w' : '', text: s.storage }, s.node && o.nodes.length > 1 && ['·', { obj: { node: s.node } }]] },
    { label: 'Kind', get: (s) => kindName(s.type), mute: true, hideNarrow: true },
    { label: 'Used', get: (s) => s.up && [`${pct(s.used, s.total)}%`, { bar: { value: s.used, max: s.total, warn: FULL, bad: VERY_FULL } }], sort: (s) => pct(s.used, s.total) },
    { label: 'Free', get: (s) => (s.up ? size(freeOf(s.row)) : { text: 'not reachable', tone: 'bad' }), sort: (s) => freeOf(s.row) },
  ]} empty={{ title: need('Datastore.Audit', '/storage') ? 'No storage that you can see' : 'No storage' }} />
{:else if k === 'store'}
  <MeterTile {...frame} title={name} bars={(own?.stores ? stores : stores.filter((s) => s.up).slice(0, 3)).map((s) => ({ label: [{ text: s.storage, to: `storage/${s.storage}` }, !!s.node && o.nodes.length > 1 && { obj: { node: s.node }, tone: 'mute' }], value: s.used, max: s.total || 1, warn: FULL, bad: VERY_FULL, text: s.up ? `${pct(s.used, s.total)}%, ${size(freeOf(s.row))} free` : 'not reachable' }))}
    empty={{ title: need('Datastore.Audit', '/storage') ? 'No storage that you can see' : 'No storage' }} />
{:else if k === 'glist'}
  <ListTile {...frame} title={own ? name : showTpl ? 'Templates' : TITLE[kind]} id={own ? own.id : 'guests'} many={guestMany()} rows={listed} key={(g) => g.id} link={guestPage} actions={own ? undefined : switches} off={(g) => g.status !== 'running'}
    filters={own ? [['Running', (g) => g.status === 'running'], ['Stopped', (g) => g.status !== 'running']] : []} cols={guestCols('name', ...cols)}
    empty={own ? { title: 'No guests to show', text: need('VM.Audit', '/vms') ? 'None of the chosen guests is there, or you may not see them.' : some ? 'None of the chosen guests is there.' : 'There are none on this cluster.' } : { title: showTpl ? 'No templates' : showStopped ? `No ${ONE}s ${need('VM.Audit', '/vms') ? 'that you can see' : 'on this cluster'}` : `No running ${ONE}s` }} />
{:else if k === 'gstatus'}
  <StatsTile {...frame} title={name} items={[
    { label: 'Running', dot: '', val: running.length }, { label: 'Stopped', dot: 'o', val: mine.length - running.length }, { label: 'Templates', val: tpls.length },
    { label: 'HA managed', val: denied('/cluster/ha/status/current') ? 'No access' : o.missed.includes('HA') ? LOST : `${mine.filter(inHa).length} of ${mine.length}` },
    { label: 'Backed up (24 h)', dot: noTasks || lostTasks ? 'o' : bare.length ? 'w' : '', val: noTasks ? 'No access' : lostTasks ? LOST : `${mine.length - bare.length} of ${mine.length}` }]} />
{:else if k === 'backups'}
  <FactsTile {...frame} title={name} why={noTasks} what="the backups" facts={[
    { label: 'Backed up (24 h)', dot: lostTasks ? 'o' : bare.length ? 'w' : '', val: lostTasks ? LOST : `${mine.length - bare.length} of ${mine.length}` },
    !lostTasks && !!bare.length && { label: 'Missing', val: [joined(bare.slice(0, 8).map((g) => ({ obj: { r: g }, to: `${guestPage(g)}/backups` }))), bare.length > 8 && `and ${bare.length - 8} more`] }]} />
{:else if k === 'top'}
  <ListTile {...frame} title={name} pick={false} summary="" rows={running} key={(g) => g.id} link={guestPage} sort={[1, -1]} search={0} cols={guestCols('name', ['cpu', { once: false }], 'memoryShare', net, io)} empty={{ title: GT ? `No running ${ONE}s` : 'No running guests' }} />
{:else if k === 'lcpu' || k === 'lmem' || k === 'lnet' || k === 'ldisk'}<LiveChart {...frame} title={own?.title} what={k} of={kind} only={some ? mine : undefined} {note} />
{:else if k === 'tasks'}
  <ListTile {...frame} title={name} what="the tasks" path="/cluster/tasks" pick={false} summary="" sort="given" search={0} rows={recent} key={(t) => t.upid} onRow={openTaskLog} cols={taskCols('name', 'guest', ['node', { hideNarrow: true }], 'when')} empty={{ title: noTasks ? 'No tasks that you started' : some ? 'No tasks for these guests lately' : 'No tasks yet' }} />
{:else if k === 'links'}
  <!-- custom: web links and buttons people chose, no data -->
  <CustomTile {...frame} title={name} width={300} foot={[!!own?.acts?.length && !!mine.length && ['The buttons are for:', joined(mine.slice(0, 8).map((r) => ({ obj: { r } }))), mine.length > 8 && `and ${mine.length - 8} more`], doing]} empty={own?.links?.length || own?.acts?.length ? null : { title: 'No links yet', text: 'Edit the page, then open the settings of this tile.' }}>
    {#if own?.links?.length}<ul>{#each own.links as l, i (i)}<li><a href={l.href} target="_blank" rel="noopener noreferrer">{l.text}</a></li>{/each}</ul>{/if}
    {#if own?.acts?.length}<div class="acts">{#each own.acts as d (d)}{@const no = mine.length && !may(d).length ? need(RIGHT[d], `/vms/${mine[0].vmid}`) : ''}<button class="btn g" disabled={!!no || !!doing || !mine.length} title={no || (mine.length ? undefined : 'No guests to show')} onclick={() => run(d)}>{doingName(d)}</button>{/each}</div>{/if}
  </CustomTile>
{:else if k === 'note'}
  <TextTile {...frame} title={name} text={own?.text ?? ''} {onEdit} empty={{ title: 'Nothing written yet' }} />
{/if}

<style>
  .sw { display: flex; align-items: center; gap: 6px; font-size: var(--fs-sm); color: var(--mute); white-space: nowrap; }
  ul { list-style: none; margin: 0; padding: 0; }
  li + li { border-top: 1px solid var(--row-line); }
  li a { display: block; padding: var(--row-pad) 0; color: var(--acc); overflow-wrap: anywhere; }
  .acts { display: flex; flex-wrap: wrap; gap: 8px; }
  ul + .acts { margin-top: 10px; }
</style>
