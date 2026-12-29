<script lang="ts">
  // A node's network: a map (port → bridge → how many guests use it), every
  // interface with its settings, and changes that wait to be applied.
  import { Buttons, ChangesTile, DiagramTile, ListTile, NoticeTile, Page } from '../../tiles';
  import { denied, need } from '../../../lib/rights.svelte';
  import { plain } from '../../../lib/rights';
  import { getAll, opt } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { allGuests, cluster } from '../../../lib/cluster.svelte';
  import { TYPES, CREATABLE, under, words, type Iface } from '../../../lib/nodenet';
  import { addIface, editIface, deleteIface, applyNetwork, revertNetwork } from '../../../lib/nodeforms';

  let { node }: { node: string } = $props();
  let net = $state<Iface[] | null>(null);
  let changes = $state('');
  let failed = $state('');
  let cfgs = $state<any[]>([]);
  let applying = $state(false);
  let type = $state('bridge');

  const nics = $derived((net ?? []).filter((x) => x.type === 'eth' || x.type === 'bond').sort((a, b) => a.iface.localeCompare(b.iface)));
  const brs = $derived((net ?? []).filter((x) => x.type === 'bridge' || x.type === 'OVSBridge'));
  const all = $derived([...(net ?? [])].sort((a, b) => a.iface.localeCompare(b.iface, undefined, { numeric: true })));
  const portsOf = (b: Iface) => words(b.type === 'OVSBridge' ? b.ovs_ports : b.bridge_ports);
  const free = $derived(nics.filter((n) => !(net ?? []).some((b) => b.iface !== n.iface && under(b).includes(n.iface))));
  const onBridge = (b: string) => cfgs.filter((c) => Object.entries(c).some(([k, v]) => /^net\d+$/.test(k) && String(v).split(',').includes('bridge=' + b))).length;
  const addrs = (i: Iface) => [i.cidr ?? (i.method === 'dhcp' ? 'DHCP' : ''), i.cidr6 ?? (i.method6 === 'dhcp' ? 'DHCP (IPv6)' : i.method6 === 'auto' ? 'automatic (IPv6)' : '')].filter(Boolean).join(', ');

  async function load() {
    try {
      const r = await getAll<Iface[]>(`/nodes/${node}/network`);
      net = r.data ?? []; changes = r.changes ?? ''; failed = '';
    } catch (e) { failed = plain(e); }
    const here = allGuests().filter((g) => g.node === node);
    cfgs = (await Promise.all(here.map((g) => opt<any>(`/nodes/${node}/${g.type}/${g.vmid}/config`)))).map((c) => c ?? {});
  }
  // Again once the guest list is in, so the counts don't start at 0.
  $effect(() => { void cluster.loaded; return live(load); });
  const path = $derived(`/nodes/${node}/network`);
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', `/nodes/${node}`));
</script>

<Page title="Network" {node} sub="Edits are saved first and applied when you say so. Before applying something that could cut the node off (its address, gateway, or what they run on), you type its name.">
  {#snippet head()}{#if net}<select bind:value={type} aria-label="What to add">{#each CREATABLE as t (t)}<option value={t}>{TYPES[t]}</option>{/each}</select><Buttons list={[{ label: '+ Add', run: () => addIface(node, type, net!), no, off: applying, look: 'main' }]} />{/if}{/snippet}
  {#if failed && !denied(path)}<NoticeTile kind="warn" text={net ? `Couldn't read the network of this node just now, so this may be out of date: ${failed}` : `Couldn't read the network of this node just now: ${failed}`} />{/if}
  {#if changes}<ChangesTile sub="Saved, but not in use. They also take effect when the node restarts." diffs={[{ text: changes }]}
    buttons={[{ label: 'Discard…', run: () => revertNetwork(node), no, off: applying }, { label: applying ? 'Applying…' : 'Apply…', run: () => applyNetwork(node, changes, onBridge, (b) => { applying = b; if (!b) load(); }), no, off: applying, look: 'main' }]} />{/if}
  {#if net || !failed || denied(path)}
    <DiagramTile title="How it is connected" what="this node's network" {path} heads={['Ports', 'Bridges and their guests']} empty={{ title: 'No bridges and no ports' }} links={net && [
      ...brs.map((b) => { const ports = portsOf(b), gc = onBridge(b.iface); return { key: b.iface,
        from: ports.length ? ports.map((p) => { const n = nics.find((x) => x.iface === p); return { name: p, sub: n ? [n.type === 'bond' && 'bond ·', n.active ? 'up' : 'down'] : '', faded: !!n && !n.active }; }) : [{ name: 'no port', sub: 'internal' }],
        to: [{ name: { text: b.iface, strong: true }, sub: [addrs(b) || 'no address', !!b.bridge_vlan_aware && '· VLAN aware', b.comments && `· ${b.comments.trim()}`], note: need('VM.Audit', '/vms') ? `${gc} guest${gc === 1 ? '' : 's'} you can see` : `${gc} guest${gc === 1 ? '' : 's'}` }] }; }),
      ...free.map((n) => ({ key: n.iface, apart: true, from: [{ name: n.iface, sub: n.active ? 'up · unused' : 'down · unused', faded: true }], to: [] })),
    ]} />
  {/if}
  {#if net}<ListTile title="Interfaces" rows={all} key={(i) => i.iface} filters={[['Down', (i) => !i.active]]} cols={[
    { label: 'Name', get: (i) => i.iface },
    { label: 'Type', get: (i) => TYPES[i.type] ?? i.type, search: true },
    { label: 'Now', get: (i) => ({ dot: i.active ? '' : 'w', text: i.active ? 'up' : 'down' }) },
    { label: 'Address', get: addrs, search: true, card: 'body' },
    { label: 'Gateway', get: (i) => [i.gateway, i.gateway6].filter(Boolean).join(', ') },
    { label: 'Runs on', get: (i) => [...new Set(under(i))].join(', '), search: true },
    { label: 'At boot', get: (i) => (i.autostart ? 'yes' : 'no'), adv: true },
    { label: 'MTU', get: (i) => i.mtu ?? 'default', adv: true },
    { label: 'Note', get: (i) => i.comments?.trim(), adv: true, search: true },
  ]} acts={(i) => !!TYPES[i.type] && { no: applying ? 'Changes are being applied' : no, label: i.iface, edit: () => editIface(node, i, net!), del: () => deleteIface(node, i, net!, onBridge(i.iface)) }} />{/if}
</Page>
