<script lang="ts">
  // Fabrics (routes between the nodes themselves) with their members and how
  // each is doing, and the controllers that exchange routes for EVPN zones.
  import { CustomTile, ListTile, NoticeTile, Page, type Cell } from '../../tiles';
  import { denied, need } from '../../../lib/rights.svelte';
  import SdnChanges from '../../SdnChanges.svelte';
  import { waits } from '../../sdnmark';
  import { opt } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { nodes } from '../../../lib/cluster.svelte';
  import { sdn, watchSdn } from '../../../lib/sdnstate.svelte';
  import { fabricForm, delFabric, fabricNodeForm, delFabricNode, wgIfaceForm, delWgIface, controllerForm, delController } from '../../../lib/sdnforms';
  import { PROTOCOLS, CONTROLLER_TYPES, next, on, parseProps, stateOf, words } from '../../../lib/sdn';

  $effect(() => watchSdn());
  const fabrics = $derived(sdn.lists.fabrics);
  const members = (id: string) => sdn.lists.fabricNodes.filter((n) => n.fabric_id === id);
  const live_ = (l: any[]) => l.filter((x) => stateOf(x) !== 'deleted');

  // neighbours each member sees now; older versions can't say
  let seen = $state<Record<string, any[] | null>>({});
  const askKey = $derived(sdn.lists.fabricNodes.filter((n) => stateOf(n) !== 'new' && nodes().some((x) => x.node === n.node_id && x.status === 'online')).map((n) => `${n.fabric_id}/${n.node_id}`).join(' '));
  $effect(() => { const l = askKey.split(' ').filter(Boolean); return live(async () => {
    seen = Object.fromEntries(await Promise.all(l.map(async (k) => { const [f, n] = k.split('/'); return [k, await opt<any[]>(`/nodes/${n}/sdn/fabrics/${f}/neighbors`)] as const; })));
  }); });
  const about = (f: any) => [PROTOCOLS[f.protocol] ?? f.protocol, f.ip_prefix, f.ip6_prefix, f.area != null && `area ${f.area}`, on(f.bfd) && 'BFD', f.route_filter && `routes from list ${f.route_filter}`].filter(Boolean).join(' · ');
  const ifaces = (n: any) => [n.interfaces ?? []].flat().map(parseProps);
  const ctl = (c: any) => c.type === 'isis' ? `${c.node} · domain ${c['isis-domain']} · ${words(c['isis-ifaces']).join(', ')}` : [c.node, c.asn && `AS ${c.asn}`, c.fabric ? `over fabric ${c.fabric}` : words(c.peers).length && `peers ${words(c.peers).join(', ')}`].filter(Boolean).join(' · ');

  function ports(f0: any, ms: any[], m0: any): Cell {
    const m = next(m0);
    if (next(f0).protocol !== 'wireguard') return ifaces(m).map((i) => i.name + (i.ip ? ` (${i.ip})` : '')).join(', ') || 'none';
    if (m.role === 'external') return null;
    const no = need('SDN.Allocate', `/sdn/fabrics/${f0.id}`) || need('Sys.Modify', `/nodes/${m.node_id}`), gone = stateOf(m0) === 'deleted';
    return [...ifaces(m).flatMap((i, k): Cell[] => [
      { text: `${i.name}${i.ip ? ` · ${i.ip}` : ''}${i.listen_port ? ` · port ${i.listen_port}` : ''}`, br: k > 0, acts: gone ? undefined : { no, label: `${i.name} on ${m.node_id}`, edit: () => wgIfaceForm(f0, live_(ms), m0, i.name), del: () => delWgIface(f0.id, m0, i.name) } },
      i.public_key && { mono: i.public_key, title: 'Public key', tone: 'mute', br: true },
    ]), !gone && { text: '+ Interface', run: () => wgIfaceForm(f0, live_(ms), m0), no, br: !!ifaces(m).length }];
  }
</script>

<Page title="Fabrics & controllers" advanced sub="How the nodes find routes to each other and to outside routers. Most home networks need neither."
  buttons={[{ label: '+ Controller', run: () => controllerForm(), no: need('SDN.Allocate', '/sdn/controllers') }, { label: '+ Fabric', run: () => fabricForm(), no: need('SDN.Allocate', '/sdn/fabrics'), look: 'main' }]}>
  <SdnChanges />
  {#if !sdn.loaded}{#if !sdn.failed}<CustomTile title="Fabrics" loading />{/if}
  {:else}
    {#each fabrics as f0 (f0.id)}{@const f = next(f0)}{@const ms = members(f0.id)}{@const gone = stateOf(f0) === 'deleted'}{@const noFab = need('SDN.Allocate', `/sdn/fabrics/${f0.id}`)}
      <ListTile title={f0.id} chip={waits(f0)} sub={about(f)} rows={ms} key={(m) => m.node_id} pick={false} buttons={[!gone && { label: `+ Add to ${f0.id}`, run: () => fabricNodeForm(f0, ms), no: noFab }, !gone && { label: 'Edit', run: () => fabricForm(f0), no: noFab }, !gone && { label: 'Delete…', run: () => delFabric(f, live_(ms).length), no: noFab }]}
        acts={(m0) => stateOf(m0) !== 'deleted' && { no: noFab || need('Sys.Modify', `/nodes/${m0.node_id}`), label: m0.node_id, edit: () => fabricNodeForm(f0, ms, m0), del: () => delFabricNode(f0.id, next(m0)) }}
        cols={[
          { label: 'Member', get: (m0) => [m0.role === 'external' ? { text: m0.node_id, small: ' outside the cluster' } : { obj: { node: m0.node_id } }, waits(m0)] },
          { label: 'Address', get: (m0) => { const m = next(m0); return [m.ip, m.ip6, m.endpoint, m.asn && `AS ${m.asn}`].filter(Boolean).join(', '); } },
          { label: f.protocol === 'wireguard' ? 'WireGuard interfaces' : 'Ports', get: (m0) => ports(f0, ms, m0) },
          { label: 'Neighbors now', get: (m0) => { const nb = seen[`${f0.id}/${m0.node_id}`]; return nb === undefined ? null : nb === null ? (denied(`/nodes/${m0.node_id}/sdn/fabrics/${f0.id}/neighbors`) ? 'no access' : 'unknown') : nb.length ? nb.map((x) => `${x.neighbor}${x.status ? ` (${x.status})` : ''}`).join(', ') : 'none'; } },
        ]}
        empty={{ title: 'Nobody in it yet', text: 'Add each node with its address and the ports that lead to the others.' }} />
    {:else}<NoticeTile title="No fabrics{need('SDN.Audit|SDN.Allocate', '/sdn/fabrics') ? ' that you can see' : ''}" text="A fabric is useful when nodes are wired straight to each other, for example in a ring for Ceph, so traffic finds another way when a cable fails." />{/each}
    <ListTile title="Controllers" rows={sdn.lists.controllers} key={(c) => c.controller} pick={false} cols={[
      { label: 'Name', get: (c) => [c.controller, waits(c)] },
      { label: 'Type', get: (c) => CONTROLLER_TYPES[next(c).type] ?? next(c).type },
      { label: 'Settings', get: (c) => ctl(next(c)) },
    ]} acts={(c0) => stateOf(c0) !== 'deleted' && { no: need('SDN.Allocate', '/sdn/controllers'), label: c0.controller, edit: next(c0).type === 'faucet' ? undefined : () => controllerForm(c0), del: () => delController(next(c0)) }}
      empty={{ title: `No controllers${need('SDN.Audit|SDN.Allocate', '/sdn/controllers') ? ' that you can see' : ''}`, text: 'Only EVPN zones, and nodes that share routes with an outside router, need one.' }} />
  {/if}
</Page>
