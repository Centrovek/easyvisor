<script lang="ts">
  // Setting up a cluster: create one, join one, or get the text another node
  // needs to join. Create and Join only show before there is a cluster.
  import { FactsTile, ListTile, NoticeTile, Page, TextTile } from '../../tiles';
  import { rootOnly } from '../../../lib/rights.svelte';
  import { plain } from '../../../lib/rights';
  import { get, kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { cluster, allGuests } from '../../../lib/cluster.svelte';
  import { encodeJoin, linksOf } from '../../../lib/clusterjoin';
  import { createCluster, joinCluster } from '../../../lib/clusterforms';

  let st = $state<any[] | null>(null);
  let conf = $state<any[]>([]);
  let q = $state<Record<string, any>>({});
  let failed = $state(false);
  let info = $state('');
  let err = $state('');

  $effect(() => live(async () => {
    const s = await kept<any[]>('/cluster/status');
    failed = !s;
    if (!s) return;
    st = s;
    if (!s.some((x) => x.type === 'cluster')) return;
    const [n, d] = await Promise.all([kept<any[]>('/cluster/config/nodes'), kept<any>('/cluster/config/qdevice')]);
    conf = n ?? []; q = d ?? {};
  }));
  const clus = $derived(st?.find((x) => x.type === 'cluster'));
  const members = $derived((st ?? []).filter((x) => x.type === 'node').sort((a, b) => a.name.localeCompare(b.name)));
  const local = $derived(members.find((n) => n.local)?.name ?? members[0]?.name);
  const confOf = (name: string) => conf.find((c) => (c.node ?? c.name) === name);
  const oneLink = $derived(conf.length > 1 && conf.every((c) => Object.keys(linksOf(c)).length < 2));
  const mine = $derived(allGuests().length);

  async function show() {
    err = '';
    try { info = encodeJoin(await get('/cluster/config/join')); } catch (e) { err = plain(e); }
  }
</script>

<Page title="Cluster setup" buttons={[clus && !info && { label: 'Add a node…', run: show, look: 'main' }]}
  sub={clus ? [`${clus.name} · ${clus.nodes} node${clus.nodes === 1 ? '' : 's'} ·`, { dot: clus.quorate ? '' : 'b', text: clus.quorate ? 'enough nodes are online to make changes' : 'too few nodes are online, so nothing can be changed' }]
    : st && [{ obj: { node: local } }, 'is on its own. A cluster lets you manage several nodes together and move guests between them.']}>
  {#if st && !clus}
    <NoticeTile title="Start a cluster here" text="Its guests and settings stay as they are, and other nodes can join." buttons={[{ label: 'Create a cluster…', run: () => createCluster(local), no: rootOnly(), look: 'main' }]} />
    <NoticeTile title="Join another node's cluster" text={mine ? `This node has ${mine} guest${mine === 1 ? '' : 's'}. Proxmox only lets an empty node join, because guest IDs could clash. Back them up, remove them here, and restore them after joining.` : "This node takes over that cluster's users and settings."}
      buttons={[{ label: 'Join a cluster…', run: () => joinCluster(local), no: rootOnly(), off: !!mine || !cluster.loaded, look: 'main' }]} />
  {:else}
    {#if err}<NoticeTile kind="bad" text={err} />{/if}
    {#if info}<TextTile title="Join information" mono text={info} buttons={[{ label: 'Close', run: () => { info = ''; err = ''; } }]}
      sub="On the new node, which must have no guests and the same Proxmox VE version, open Cluster setup, choose “Join a cluster” and paste this. The standard Proxmox page takes it too. You also need this cluster's root password." />{/if}
    <ListTile title="Nodes" rows={st && members} key={(n) => n.name} pick={false} what="the cluster's state" path="/cluster/status" error={failed && !st ? "Couldn't read the cluster's state." : ''} cols={[
      { label: 'Node', get: (n) => [{ obj: { node: n.name } }, !!n.local && { chip: 'this page' }] },
      { label: 'Cluster address', get: (n) => Object.values(linksOf(confOf(n.name))).join(', ') || n.ip },
      { label: 'Votes', get: (n) => confOf(n.name)?.quorum_votes },
      { label: 'Node ID', get: (n) => confOf(n.name)?.nodeid ?? n.nodeid, adv: true },
    ]} foot={[oneLink && 'The nodes talk over one network. If it fails, they lose touch with each other; a second one can only be added by editing the cluster configuration in a shell.',
      members.length === 2 && !Object.keys(q).length && 'With two nodes, both must be online to make changes. A third node or a QDevice avoids that.']} />
    {#if Object.keys(q).length}<FactsTile title="QDevice" adv facts={Object.entries(q).map(([k, v]) => ({ label: k, val: typeof v === 'object' ? JSON.stringify(v) : String(v) }))} />{/if}
  {/if}
</Page>
