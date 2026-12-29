<script lang="ts">
  // One virtual network: its subnets, the guests on it, and its firewall.
  import { CustomTile, ListTile, NoticeTile, Page } from '../../tiles';
  import { need } from '../../../lib/rights.svelte';
  import FwRules from '../../FwRules.svelte';
  import SdnChanges from '../../SdnChanges.svelte';
  import { waits } from '../../sdnmark';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { cluster } from '../../../lib/cluster.svelte';
  import { addFwRule } from '../../../lib/creators';
  import { addGroupRule } from '../../../lib/firewallforms';
  import { sdn, watchSdn } from '../../../lib/sdnstate.svelte';
  import { vnetForm, subnetForm, delSubnet, vnetFwForm, guestNets } from '../../../lib/sdnforms';
  import { SDN, ZONE_TYPES, next, on, stateOf, subnetCidr, readRanges, rangeText } from '../../../lib/sdn';

  let { id }: { id: string } = $props();
  const base = $derived(`${SDN}/vnets/${encodeURIComponent(id)}/firewall`);
  let fw = $state<any>(null);
  let rules = $state<any[]>([]);
  let fwFailed = $state(false);
  let used = $state<{ list: any[]; missed: number } | null>(null);

  $effect(() => watchSdn());
  $effect(() => live(async () => {
    const [o, r] = await Promise.all([kept<any>(base + '/options'), kept<any[]>(base + '/rules')]);
    fwFailed = !o; fw = o ?? {}; rules = r ?? [];
  }));
  $effect(() => { if (cluster.loaded) guestNets().then((g) => { used = { list: g.on.get(id) ?? [], missed: g.missed }; }); });
  const v0 = $derived(sdn.lists.vnets.find((x) => x.vnet === id));
  const v = $derived(v0 && next(v0));
  const zone = $derived(next(sdn.lists.zones.find((z) => z.zone === v?.zone) ?? {}));
  const subnets = $derived(sdn.lists.subnets.filter((s) => s.vnet === id));
  /** Why the user can't change these. */
  const no = $derived(need('SDN.Allocate', `/sdn/zones/${v?.zone}/${id}`));
</script>

<Page title={v0 ? [id, waits(v0)] : id} crumb={[['SDN & networks', 'sdn']]} sub={v && [v.alias, `${ZONE_TYPES[zone.type] ?? zone.type ?? ''} zone ${v.zone}`, v.tag && `tag ${v.tag}`, on(v.vlanaware) && 'VLAN tags allowed inside', on(v['isolate-ports']) && 'guests kept apart'].filter(Boolean).join(' · ')}
  buttons={[v0 && stateOf(v0) !== 'deleted' && { label: 'Edit', run: () => vnetForm(v0), no }, v0 && stateOf(v0) !== 'deleted' && { label: '+ Subnet', run: () => subnetForm(id, zone), no, look: 'main' }]}>
  <SdnChanges />
  {#if !sdn.loaded}{#if !sdn.failed}<CustomTile title="Subnets" loading />{/if}
  {:else if !v}<NoticeTile title={need('SDN.Audit|SDN.Allocate', '/sdn/zones') ? `${id}: not found, or no access` : `There is no virtual network ${id}`} text={[need('SDN.Audit|SDN.Allocate', '/sdn/zones') ? 'It may have been deleted, or you may not see it.' : 'It may have been deleted.', { text: 'All networks', to: 'sdn' }]} />
  {:else}
    <ListTile title="Subnets" rows={subnets} key={(s) => s.subnet} cols={[
      { label: 'Network', get: (s0) => [subnetCidr(next(s0)), waits(s0)] },
      { label: 'Gateway', get: (s0) => next(s0).gateway },
      { label: 'Hands out (DHCP)', get: (s0) => rangeText(readRanges(next(s0)['dhcp-range'])).replace(/\n/g, ', ') || 'nothing', card: 'body' },
      { label: 'Way out', get: (s0) => (on(next(s0).snat) ? "node's address (SNAT)" : 'routed') },
      { label: 'DNS server', get: (s0) => next(s0)['dhcp-dns-server'], adv: true },
    ]} acts={(s0) => stateOf(s0) !== 'deleted' && { no, label: subnetCidr(next(s0)), edit: () => subnetForm(id, zone, s0), del: () => delSubnet(id, next(s0)) }}
      empty={{ title: 'No subnets', text: 'A subnet gives the network a gateway, a way out, and addresses to hand out.' }} />
    <ListTile title="Guests on it" rows={used && used.list} key={(g) => String(g.vmid)} pick={false} link={(g) => `${g.type === 'qemu' ? 'vm' : 'ct'}/${g.vmid}`} cols={[{ label: 'Guest', get: (g) => ({ obj: { r: g }, id: true }) }, { label: 'Node', get: (g) => ({ obj: { node: g.node } }), search: true }]}
      empty={{ title: used?.missed ? 'None found' : 'None' }} foot={[!!used?.missed && `${used.missed} guest${used.missed === 1 ? '' : 's'} couldn't be read.`]} />
    <FwRules {base} rules={fw && rules} {no} title="Firewall" draw={{ center: id, off: !on(fw?.enable), words: false, policy: { forward: fw?.policy_forward ?? 'ACCEPT' } }} what="its firewall" path={[base + '/options', base + '/rules']}
      error={fwFailed ? "Couldn't read it. A network that hasn't been applied yet has no firewall, and it needs Proxmox VE 8.3 or newer." : ''}
      sub={fw && !fwFailed && [{ dot: on(fw.enable) ? '' : 'w', text: on(fw.enable) ? `On. Traffic no rule matches is ${fw.policy_forward === 'DROP' ? 'blocked' : 'allowed'}.` : 'Off. Rules below are kept but not applied.' }, 'It covers traffic passing through this network, on nodes that use the newer (nftables) firewall.']}
      buttons={fw && !fwFailed ? [{ label: 'Options', run: () => vnetFwForm(id, fw), no }, { label: '+ Use a security group', run: () => addGroupRule(base, id), no }, { label: '+ Rule', run: () => addFwRule(base, id), no }] : []} />
  {/if}
</Page>
