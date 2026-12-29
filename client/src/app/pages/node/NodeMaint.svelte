<script lang="ts">
  // Maintenance mode for a node: what HA would move, what stays behind, how
  // full the other nodes get, and the switch itself (lib/maintenance.ts).
  import { FactsTile, MeterTile, NoticeTile, Page, joined, type Cell } from '../../tiles';
  import { denied, need } from '../../../lib/rights.svelte';
  import { plain } from '../../../lib/rights';
  import { ApiError, get, kept, PATIENCE, write } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { guests, isOff, nodes } from '../../../lib/cluster.svelte';
  import { ask } from '../../../lib/confirm.svelte';
  import { openConsole } from '../../../lib/consoles.svelte';
  import { openMigrate } from '../../../lib/migrate.svelte';
  import { command, maintDialog, maintOf, splitGuests, type HaRes, type HaStatus } from '../../../lib/maintenance';

  let { node }: { node: string } = $props();
  let ha = $state<HaRes[]>([]);
  let status = $state<HaStatus[]>([]);
  let loaded = $state(false);
  let error = $state('');
  let ceph = $state(false);
  /** Sys.Modify on /, which Proxmox wants for this. */
  const allowed = $derived(!need('Sys.Modify', '/'));
  /** The API call turned out not to exist. */
  let noApi = $state(false);
  let sending = $state(false);

  const self = $derived(nodes().find((n) => n.node === node));
  const online = $derived(!isOff(self));
  const m = $derived(maintOf(status, node, self?.hastate));
  const api = $derived(m.api && !noApi);
  const split = $derived(splitGuests(guests().filter((g) => g.node === node), ha));
  const others = $derived(nodes().filter((n) => n.node !== node && n.status === 'online'));
  // HA doesn't move guests to a node that is in maintenance itself
  const targets = $derived(others.filter((n) => !maintOf(status, n.node!, n.hastate).active && !maintOf(status, n.node!).requested));
  const share = $derived(targets.length ? split.moves.reduce((a, g) => a + (g.maxmem || 0), 0) / targets.length : 0);

  const now = $derived.by(() => {
    if (m.queued) return 'waiting for HA to pick up the request';
    if (m.requested && !m.active) return 'requested';
    if (m.requested) return split.moves.length ? `in maintenance, ${split.moves.length} HA guest${split.moves.length === 1 ? '' : 's'} still here` : 'in maintenance';
    return m.active ? 'HA is still finishing maintenance' : '';
  });
  const why = $derived(!allowed ? 'Needs a user with Sys.Modify on the whole datacenter.'
    : m.requested ? '' : !online ? `${node} is offline.` : m.disarmed ? 'HA is disarmed, so it ignores this. Arm HA first.' : '');

  const list = (gs: typeof split.rest): Cell => joined(gs.map((g) => ({ obj: { r: g } }))) ?? 'none';
  const seen = $derived(denied('/cluster/ha/status/current') || denied('/cluster/ha/resources')); // the tile says so itself

  async function load() {
    const n = node;
    const [r, s, tree] = await Promise.all([
      kept<HaRes[]>('/cluster/ha/resources'), get<HaStatus[]>('/cluster/ha/status/current').catch((e: Error) => e),
      kept<any>(`/nodes/${n}/ceph/osd`, PATIENCE),
    ]);
    if (n !== node) return;
    error = s instanceof Error ? s.message : r ? '' : "Couldn't read which guests HA manages";
    if (!(s instanceof Error)) status = s;
    ha = r ?? ha;
    const walk = (x: any): boolean => !!x && ((x.type === 'osd' && x.host === n) || (x.children ?? []).some(walk));
    ceph = walk(tree?.root);
    loaded = true;
  }
  $effect(() => { node; loaded = false; return live(load); });
  // follow HA more closely while it has something to do
  $effect(() => {
    if (!m.queued && !(m.requested && (!m.active || split.moves.length)) && !(m.active && !m.requested)) return;
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  });

  async function toggle(on: boolean) {
    const n = node;
    if (!(await ask(maintDialog(on, n, split, targets.length, m.disarmed)))) return;
    sending = true;
    try {
      await write('PUT', `/nodes/${n}/maintenance`, { 'maintenance-mode': on ? 'enable' : 'disable' });
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.status === 501) noApi = true;
      else ask({ level: 'block', title: on ? `Couldn't start maintenance mode` : `Couldn't end maintenance mode`, body: plain(e) });
    } finally { sending = false; }
  }
</script>

<Page title="Maintenance mode" {node} sub="Has HA move its guests off this node, so you can update, restart or repair it.">
  {#if !loaded || !error || seen}
    <FactsTile title={m.requested ? 'Guests on this node' : 'What will happen'} chip={now && { chip: now }} what="what HA does" path={['/cluster/ha/status/current', '/cluster/ha/resources']} facts={!loaded ? null : [
      { label: 'Managed by HA', val: [list(split.moves), !!split.moves.length && { br: true, small: !targets.length ? 'have nowhere to go: no other node is available' : split.moves.some((g) => g.type === 'lxc') ? 'move to other nodes; containers restart on the way' : 'move to other nodes' }] },
      !!split.off.length && { label: 'Managed by HA, set to stopped', val: [list(split.off), { br: true, small: 'stay on this node' }] },
      { label: 'Not managed by HA', val: [list(split.rest), !!split.rest.length && { br: true, small: 'stay on this node; move them or shut them down yourself' }] },
      ceph && { label: 'Ceph', val: ['has OSDs on this node', { br: true, small: "not changed; set noout first if you'll take the node down" }] },
    ]} buttons={!loaded ? [] : [
      !!split.rest.length && !!others.length && { label: 'Migrate the others…', run: () => openMigrate(split.rest), no: split.rest.map((g) => need('VM.Migrate', `/vms/${g.vmid}`)).find(Boolean) ?? '' },
      m.known && api && { label: m.requested ? 'Leave maintenance mode…' : 'Enter maintenance mode…', run: () => toggle(!m.requested), no: why, off: sending || m.queued, look: 'main' }]}
      foot={[loaded && m.known && api && why, loaded && !m.known && "HA has no status for this node, so it can't be put in maintenance mode. This is normal if HA was never used on this cluster: add a guest to it under Datacenter → High availability."]} />
    <MeterTile title="Room on other nodes" bars={!loaded ? null : !others.some((n) => n.maxmem) ? [] : others.map((n) => ({ label: '', obj: { r: n }, value: n.mem ?? 0, max: n.maxmem ?? 1, ...(!n.maxmem ? { text: 'you may not see it' } : targets.includes(n) ? { after: (n.mem ?? 0) + share } : { text: 'in maintenance' }) }))} empty={others.length ? { title: 'You may not see how full the other nodes are', text: need('Sys.Audit', '/nodes') } : { title: 'No other node online' }} foot={[others.some((n) => n.maxmem) && 'An estimate of memory use: HA guests spread evenly, using all their memory.']} />
    {#if loaded && m.known && !api}
      <NoticeTile title="Needs a command on this version" text={['This Proxmox version can only switch maintenance mode with a command; Proxmox VE 9.3 and later can do it from here. Run this as root on any online node of the cluster:', { mono: command(node, !m.requested), br: true }, m.disarmed && !m.requested && { br: true, text: 'HA is disarmed, so it ignores this. Arm HA first.' }]}
        buttons={[{ label: '＞_ Open a shell', run: () => openConsole({ kind: 'shell', node }), no: need('Sys.Console', `/nodes/${node}`), off: !online }]} />
    {/if}
  {:else}<NoticeTile kind="warn" text={`Couldn't check maintenance mode: ${error}`} />{/if}
</Page>
