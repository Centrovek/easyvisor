<script lang="ts">
  // SDN: zones, the virtual networks in them, and how each zone is doing on
  // each node.
  import { DiagramTile, Page, joined } from '../../tiles';
  import { need, needSome } from '../../../lib/rights.svelte';
  import SdnChanges from '../../SdnChanges.svelte';
  import { waits } from '../../sdnmark';
  import { sdn, watchSdn } from '../../../lib/sdnstate.svelte';
  import { zoneForm, delZone, vnetForm, delVnet } from '../../../lib/sdnforms';
  import { ZONE_TYPES, next, stateOf, subnetCidr, readRanges, words } from '../../../lib/sdn';
  import { cluster } from '../../../lib/cluster.svelte';

  $effect(() => watchSdn());
  const zones = $derived(sdn.lists.zones);
  const vnets = $derived(sdn.lists.vnets.map((v) => ({ v, n: next(v) })));
  const subs = (vnet: string) => sdn.lists.subnets.filter((s) => s.vnet === vnet && stateOf(s) !== 'deleted').map(next);
  // the cluster list has one entry per zone and node; newer versions call them "network"
  const health = $derived((cluster.resources as any[]).filter((r) => (r.type === 'sdn' || (r.type === 'network' && r['network-type'] === 'zone')) && zones.some((z) => z.zone === (r.sdn ?? r.network))));
  const how = (z: any) => [z.bridge && `on ${z.bridge}`, z.tag && `outer tag ${z.tag}`, z.fabric && `over fabric ${z.fabric}`, z.controller && `controller ${z.controller}`, words(z.exitnodes).length && `out through ${words(z.exitnodes).join(', ')}`, z.dhcp && 'DHCP', words(z.nodes).length && `only on ${words(z.nodes).join(', ')}`].filter(Boolean).join(' · ');

  const zoneRow = (z0: any) => {
    const z = next(z0), gone = stateOf(z0) === 'deleted', noZone = need('SDN.Allocate', `/sdn/zones/${z.zone}`), here = health.filter((h) => (h.sdn ?? h.network) === z.zone);
    return {
      key: z0.zone,
      from: [{ name: [{ text: z.zone, strong: true }, waits(z0)], sub: `${ZONE_TYPES[z.type] ?? z.type}${how(z) ? ' · ' + how(z) : ''}`, acts: gone ? null : { no: noZone, label: z.zone, edit: () => zoneForm(z0), del: () => delZone(z) } }],
      to: vnets.filter((x) => x.n.zone === z.zone).map(({ v, n }) => ({
        key: v.vnet, name: [{ text: v.vnet, to: `sdn/${v.vnet}` }, waits(v)], note: n.alias,
        sub: [n.tag && (['vxlan', 'evpn'].includes(z.type) ? `VXLAN ID ${n.tag}` : `tag ${n.tag}`), ...subs(v.vnet).map((s) => subnetCidr(s) + (readRanges(s['dhcp-range']).length ? ' with DHCP' : ''))].filter(Boolean).join(' · ') || 'no subnets',
        acts: stateOf(v) === 'deleted' ? null : { no: need('SDN.Allocate', `/sdn/zones/${z.zone}/${v.vnet}`), label: v.vnet, edit: () => vnetForm(v), del: () => delVnet(n) } })),
      none: need('SDN.Audit|SDN.Allocate', `/sdn/zones/${z.zone}`) ? 'none that you can see' : 'none yet',
      button: gone ? undefined : { label: `+ Network in ${z.zone}`, run: () => vnetForm(undefined, z.zone), no: noZone },
      foot: here.length ? joined(here.map((h) => ({ obj: { node: h.node }, small: ` ${h.status === 'ok' || h.status === 'available' ? 'working' : h.status ?? 'unknown'}` }))) : undefined,
    };
  };
</script>

<Page title="SDN & networks" sub="Software-defined networks shared by all nodes. Guests attach to a virtual network like to a bridge."
  buttons={[{ label: '+ Zone', run: () => zoneForm(), no: need('SDN.Allocate', '/sdn/zones') }, { label: '+ Virtual network', run: () => vnetForm(), no: needSome('SDN.Allocate'), look: 'main' }]}>
  <SdnChanges />
  {#if sdn.loaded || !sdn.failed}<DiagramTile title="Zones and their networks" heads={['Zone', 'Virtual networks']} links={sdn.loaded ? zones.map(zoneRow) : null}
    empty={{ title: `No SDN zones${need('SDN.Audit|SDN.Allocate', '/sdn/zones') ? ' that you can see' : ''}`, text: "Guests use each node's own bridges. A zone lets you define a network once (for example a VLAN for IoT devices) and use it on every node." }} />{/if}
</Page>
