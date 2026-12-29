<script lang="ts">
  // What this node runs for Ceph: its services and disks.
  import { CustomTile, NoticeTile, Page } from '../../tiles';
  import { need, rootOnly } from '../../../lib/rights.svelte';
  import CephFound from '../../ceph/CephFound.svelte';
  import CephOsds from '../../ceph/CephOsds.svelte';
  import CephServices from '../../ceph/CephServices.svelte';
  import { live } from '../../../lib/guest.svelte';
  import { cluster, isOff, nodes } from '../../../lib/cluster.svelte';
  import { readCeph, type Ceph } from '../../../lib/ceph';
  import { said } from '../../../lib/lang';
  import { addOsd, install } from '../../../lib/cephforms';

  let { node }: { node: string } = $props();
  let c = $state.raw<Ceph | null>(null);
  const on = $derived(!isOff(nodes().find((n) => n.node === node)));
  const missing = $derived(on && c?.node[node]?.state === 'missing');
  const noTree = $derived(!!c && (c.state !== 'ok' || c.unread.includes('OSDs')));
  let loading = false;
  async function load() {
    if (loading) return;
    loading = true;
    const first = c === null;
    try { c = (await readCeph((part) => { if (first) c = part; })) ?? c; } finally { loading = false; }
  }
  $effect(() => { void cluster.loaded; return live(load); });
</script>

<Page title="Ceph services" {node} sub={["Pools, settings and the whole cluster's Ceph are under", { text: 'Datacenter → Ceph', to: 'ceph' }, '.']} buttons={[c?.state === 'ok' && on && !missing && !noTree && { label: '+ Disk', run: () => addOsd(c!, node), no: rootOnly(), look: 'main' }]}>
  {#if c === null}<CustomTile title="Services" loading />
  {:else if c.state === 'none'}<NoticeTile title="Ceph isn't set up" text={['Set it up under', { text: 'Datacenter → Ceph', to: 'ceph' }, '.']} />
  {:else if c.state === 'error'}<CustomTile title="Ceph" what="Ceph" path={`/nodes/${c.via}/ceph/status`} error={`Couldn't read Ceph's state: ${c.error}`} />
  {:else}
    {#if missing}<NoticeTile title="Ceph isn't installed here" text="This node only uses the cluster's Ceph. Install it to give Ceph disks or services on this node." buttons={[{ label: 'Install…', run: () => install(node, c!), no: need('Sys.Console', `/nodes/${node}`), look: 'main' }]} />{/if}
    {#if c.state === 'down'}<NoticeTile kind="bad" text="Ceph isn't answering. More than half of the monitors must run and reach each other." />
    {:else if c.unread.length}<NoticeTile kind="warn" title={c.waiting ? 'Ceph is slow to answer' : "Ceph doesn't answer everything"} text={c.waiting ? `Still waiting for its ${c.unread.map(said).join(', ')}.` : `Couldn't read its ${c.unread.map(said).join(', ')}. The rest of this page is up to date.`} />{/if}
    {#if !missing}<CephServices {c} {node} reload={load} />{/if}
    {#if !missing}{#if noTree}<CephFound {c} {node} reload={load} />{:else}<CephOsds {c} {node} reload={load} />{/if}{/if}
  {/if}
</Page>
