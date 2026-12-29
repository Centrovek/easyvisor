<script lang="ts">
  // A node's Overview: load, health (cluster, Ceph, updates, services), local
  // storage, the guests on it and its history.
  import { FactsTile, ListTile, MeterTile, NoticeTile, Page } from '../tiles';
  import { guestCols, guestPage } from '../columns';
  import { guestMany } from '../../lib/powermany';
  import { denied, need, unread } from '../../lib/rights.svelte';
  import { kept, opt, PATIENCE, write } from '../../lib/api';
  import { live } from '../../lib/guest.svelte';
  import { pulse } from '../../lib/livefeed.svelte';
  import { kindName } from '../../lib/storageview';
  import History from '../History.svelte';
  import { guests, isOff, nodes, cluster } from '../../lib/cluster.svelte';
  import { decimal, size, duration } from '../../lib/format';
  import { ask } from '../../lib/confirm.svelte';
  import { nodeDialog, powerState, type NodePowerOp } from '../../lib/power';
  import { openConsole } from '../../lib/consoles.svelte';

  let { node }: { node: string } = $props();

  let st = $state<any>(null);
  let apt = $state<any[] | null>(null);
  let services = $state<any[] | null>(null);
  let cephOsds = $state<{ id: number; status: string }[]>([]);
  let cephRoles = $state<string[]>([]);
  let storage = $state<any[]>([]);
  let me = $state<any>({});
  let clus = $state<any>({});
  let loaded = $state(false);
  let nodesOnline = $state(0);
  /** Asked to restart or shut down, and not gone offline yet. */
  let leaving = $state<{ node: string; op: NodePowerOp; uptime: number } | null>(null);
  let woken = $state('');
  let waking = $state('');

  const nd = $derived(nodes().find((n) => n.node === node));
  /** Not known to be off. In an unknown state it usually runs, so its pages and buttons stay. */
  const online = $derived(!isOff(nd));
  const silent = $derived(online && nd?.status !== 'online');
  const mine = $derived(guests().filter((g) => g.node === node));
  const failedSvc = $derived((services ?? []).filter((s) => s['unit-state'] === 'enabled' && s.state !== 'running' && s.active !== 'active'));

  async function load() {
    const status = await kept<any[]>('/cluster/status', PATIENCE);
    me = status?.find((x) => x.type === 'node' && x.name === node) ?? {};
    clus = status?.find((x) => x.type === 'cluster') ?? {};
    nodesOnline = (status ?? []).filter((x) => x.type === 'node' && x.online).length;
    if (!cluster.loaded) return; // the effect below runs again once it is
    if (isOff(nodes().find((n) => n.node === node))) { loaded = true; leaving = null; return; }
    const B = `/nodes/${node}`;
    const [s, a, sv, osd, mons, mgrs, stor] = await Promise.all([
      kept(B + '/status', PATIENCE), kept<any[]>(B + '/apt/update', PATIENCE), kept<any[]>(B + '/services', PATIENCE),
      kept<any>(B + '/ceph/osd', PATIENCE), kept<any[]>(B + '/ceph/mon', PATIENCE), kept<any[]>(B + '/ceph/mgr', PATIENCE), kept<any[]>(B + '/storage', PATIENCE),
    ]);
    if (leaving && s && (s as any).uptime < leaving.uptime) leaving = null; // back already
    st = s; apt = a; services = sv;
    const osds: { id: number; status: string }[] = [];
    const walk = (x: any) => { if (!x) return; if (x.type === 'osd' && x.host === node) osds.push(x); (x.children ?? []).forEach(walk); };
    walk(osd?.root);
    cephOsds = osds;
    cephRoles = [...((mons ?? []).some((m) => m.name === node || m.host === node) ? ['monitor'] : []), ...((mgrs ?? []).find((m) => m.name === node || m.host === node) ? ['manager'] : [])];
    storage = (stor ?? []).filter((x) => !x.shared && x.enabled !== 0 && x.active).sort((a, b) => a.storage.localeCompare(b.storage));
    loaded = true;
  }

  const CEPH = $derived(`/nodes/${node}/ceph/osd`);
  const noCluster = $derived(!me.name && unread('/cluster/status'));

  async function power(op: NodePowerOp) {
    const n = node;
    const [ha, dc] = await Promise.all([opt<any[]>('/cluster/ha/resources', PATIENCE), opt<any>('/cluster/options', PATIENCE)]);
    const managed = new Set((ha ?? []).filter((x) => x.state !== 'ignored').map((x) => x.sid));
    const on = guests().filter((g) => g.node === n && ['on', 'paused'].includes(powerState(g)));
    const isHa = (g: (typeof on)[number]) => managed.has((g.type === 'qemu' ? 'vm:' : 'ct:') + g.vmid);
    const name = (g: (typeof on)[number]) => g.name ?? String(g.vmid);
    const policy = typeof dc?.ha === 'string' ? /shutdown_policy=(\w+)/.exec(dc.ha)?.[1] : dc?.ha?.shutdown_policy;
    const ok = await ask(nodeDialog(op, n, {
      guests: on.filter((g) => !isHa(g)).map(name), haGuests: on.filter(isHa).map(name), policy: policy ?? 'conditional',
      osds: cephOsds.map((o) => o.id), nodesOnline, nodesTotal: clus.nodes ?? 1, local: !!me.local,
      guestsUnknown: silent, osdsUnknown: unread(CEPH),
    }));
    if (!ok) return;
    try {
      await write('POST', `/nodes/${n}/status`, { command: op });
      leaving = { node: n, op, uptime: st?.uptime ?? 0 };
    } catch (e) { ask({ level: 'block', title: op === 'reboot' ? 'Restart failed' : 'Shutdown failed', body: (e as Error).message }); }
  }

  async function wake() {
    const n = node;
    waking = n;
    woken = '';
    try { await write('POST', `/nodes/${n}/wakeonlan`); woken = n; }
    catch (e) { ask({ level: 'block', title: `Couldn't wake ${n}`, body: (e as Error).message, facts: [{ t: "Wake-on-LAN needs the node's MAC address. Set it on the node's Notes & options page, which only works while the node is on" }] }); }
    finally { waking = ''; }
  }

  // the load at the top and the live graphs
  $effect(() => { if (online) return pulse(`/nodes/${node}/status`, (s) => { st = s; }); });
  $effect(() => {
    void node;
    void cluster.loaded;
    loaded = false;
    return live(load);
  });
</script>

<Page {node} live buttons={[{ label: '＞_ New shell', run: () => openConsole({ kind: 'shell', node }), no: need('Sys.Console', `/nodes/${node}`), off: !online },
    { label: 'Restart node…', run: () => power('reboot'), no: need('Sys.PowerMgmt', `/nodes/${node}`), off: !online || !loaded }, { label: 'Shut down node…', run: () => power('shutdown'), no: need('Sys.PowerMgmt', `/nodes/${node}`), off: !online || !loaded }]}
  sub={online && st ? [me.ip, `Proxmox VE ${(st.pveversion ?? '').split('/')[1] ?? ''}`, `kernel ${st['current-kernel']?.release ?? ''}`, `up ${duration(st.uptime)}`, leaving?.node === node && (leaving.op === 'reboot' ? 'restarting…' : 'shutting down…')].filter(Boolean).join(' · ') : !cluster.loaded || !loaded ? 'loading' : silent ? 'state unknown' : online ? 'online' : 'offline'}>
  {#if loaded && !online}
    <NoticeTile title={[{ obj: { node } }, 'is offline']} text={["Its guests and local storage are unavailable until it's back.", woken === node && { br: true, text: 'Wake-up signal sent. It can take a few minutes to start.' }]}
      buttons={[{ label: waking === node ? 'Sending…' : 'Wake up (Wake-on-LAN)', run: wake, no: need('Sys.PowerMgmt', `/nodes/${node}`), off: !!waking }]} />
  {:else}
    {#if silent}<NoticeTile kind="warn" title={['Proxmox doesn\'t know the state of', { obj: { node } }]} text={["Its status service (pvestatd) hasn't reported for a few minutes, often because a storage hangs. The node may well be running. Check its storage first, then restart pvestatd under", { text: 'Services', to: `node/${node}/services` }, '.']} />{/if}
    <MeterTile title="Load" what="this node's load" path={`/nodes/${node}/status`} error={loaded && !st ? "Couldn't read this node's load." : ''} bars={!st ? null : [
      { label: 'CPU', value: (st.cpu ?? 0) * 100, max: 100, warn: 101, bad: 101, text: `${Math.round((st.cpu ?? 0) * 100)}% of ${st.cpuinfo?.cpus} cores` },
      { label: 'Memory', value: st.memory?.used ?? 0, max: st.memory?.total ?? 1, text: `${size(st.memory?.used)} of ${size(st.memory?.total)}` },
      { label: 'Root disk', value: st.rootfs?.used ?? 0, max: st.rootfs?.total ?? 1, text: `${size(st.rootfs?.used)} of ${size(st.rootfs?.total)}` },
      ...(st.swap?.total ? [{ label: 'Swap', value: st.swap.used, max: st.swap.total, warn: 101, bad: 101, text: `${size(st.swap.used)} of ${size(st.swap.total)}` }] : []),
    ]} foot={[st && `Load average: ${(st.loadavg ?? []).map((x: string) => decimal(+x, 2, 2)).join(' · ')}`]} />
    <FactsTile title="Health" facts={!loaded ? null : [
      { label: 'Cluster', dot: denied('/cluster/status') || noCluster ? 'o' : clus.quorate === 0 ? 'b' : '', val: denied('/cluster/status') ? 'no access' : noCluster ? "couldn't be read" : clus.name ? `${clus.quorate ? 'quorate' : 'no quorum'} · ${clus.name}` : 'single node' },
      { label: 'Ceph', dot: denied(CEPH) || (!cephOsds.length && unread(CEPH)) ? 'o' : cephOsds.every((o) => o.status === 'up') ? '' : 'b', val: `${denied(CEPH) ? 'no access' : cephOsds.length ? cephOsds.map((o) => `osd.${o.id} ${o.status}`).join(', ') : unread(CEPH) ? "couldn't be read" : 'no OSD'}${cephRoles.length ? ' · ' + cephRoles.join(', ') : ''}` },
      { label: 'Updates', dot: apt ? (apt.length ? 'w' : '') : 'o', val: { text: apt == null ? (denied(`/nodes/${node}/apt/update`) ? 'no access' : "couldn't be read") : apt.length ? `${apt.length} to install` : 'up to date', to: `node/${node}/updates` } },
      { label: 'Services', dot: services ? (failedSvc.length ? 'b' : '') : 'o', val: { text: services == null ? (denied(`/nodes/${node}/services`) ? 'no access' : "couldn't be read") : failedSvc.length ? `${failedSvc.map((s) => s.name).join(', ')} not running` : 'all running', to: `node/${node}/services` } },
      st && { label: 'CPU model', val: st.cpuinfo?.model, adv: true },
      st && { label: 'Memory shared between VMs (KSM)', val: size(st.ksm?.shared ?? 0), adv: true },
      st && { label: 'IO delay', val: `${decimal((st.wait ?? 0) * 100, 1, 1)}%`, adv: true },
    ]} />
    <MeterTile title="Local storage" what="this node's storage" path={`/nodes/${node}/storage`} bars={!loaded ? null : storage.map((x) => ({ label: [{ text: x.storage, to: `storage/${x.storage}` }, { chip: kindName(x.type) }], value: x.used ?? 0, max: x.total ?? 1, text: `${size(x.avail)} free of ${size(x.total)}` }))} foot={[{ text: 'All storage of this node', to: `node/${node}/storage` }]} empty={{ title: need('Datastore.Audit', '/storage') ? 'No local storage that you can see' : 'No local storage' }} />
    <ListTile title="Guests on this node" pin={{ k: 'glist', which: { by: 'node', v: [node] }, cols: ['cpu', 'memoryShare', 'uptime'] }} many={guestMany()} rows={loaded ? mine : null} key={(g) => g.id} link={guestPage} cols={guestCols('name', 'type', 'cpu', 'memory', 'uptime')} empty={{ title: need('VM.Audit', '/vms') ? 'No guests on this node that you can see' : 'No guests on this node' }} />
    {#if loaded && !need('Sys.Audit', `/nodes/${node}`)}<History path="/nodes/{node}" kind="node" now={st} />{/if}
  {/if}
</Page>
