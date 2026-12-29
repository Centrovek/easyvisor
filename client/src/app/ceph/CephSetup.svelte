<script lang="ts">
  // Getting Ceph going: install it on the nodes, write its settings with the
  // first monitor, then add the rest. Shown until the first monitor answers,
  // and as a short list of what is still missing after that.
  import { ListTile, NoticeTile } from '../tiles';
  import { need, rootOnly } from '../../lib/rights.svelte';
  import type { Ceph } from '../../lib/ceph';
  import { addOsd, addPool, addService, install, setUp } from '../../lib/cephforms';
  import { awake, isOff, nodes } from '../../lib/cluster.svelte';

  let { c }: { c: Ceph } = $props();
  const has = (n: string) => ['ok', 'uninit', 'down'].includes(c.node[n]?.state ?? '');
  const ready = $derived(nodes().filter((n) => has(n.node!)).length);
  const first = $derived(awake().find(has));
  const count = (k: string) => c.svcs.filter((s) => s.kind === k && s.up).length;
  const big = $derived(nodes().length > 2);
  const osdHosts = $derived(c.hosts.filter((h) => h.osds.length).length);
  type Todo = { what: string; reason: string; label: string; run: () => void; no: string };
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', '/'));
  // what a new cluster still needs, in the order it makes sense
  const todo = $derived(c.state !== 'ok' || c.unread.length ? [] : ([
    big && count('mon') < 3 && { what: 'Add monitors until there are three', reason: `Ceph stops if ${count('mon') === 2 ? 'either' : 'the only'} one goes down.`, label: 'Add a monitor…', run: () => addService('mon', c), no },
    big && count('mgr') < 2 && { what: 'Add a second manager', reason: 'It takes over when the first one is away.', label: 'Add a manager…', run: () => addService('mgr', c), no },
    osdHosts < Math.min(3, nodes().length) && { what: 'Give Ceph disks on three nodes', reason: `${osdHosts} ${osdHosts === 1 ? 'node has' : 'nodes have'} some now.`, label: 'Add a disk…', run: () => addOsd(c), no: rootOnly() },
    c.osds.length > 0 && !c.pools.some((p) => !String(p.pool_name).startsWith('.')) && { what: 'Make a pool', reason: 'Guest disks go in it.', label: 'Add a pool…', run: () => addPool(c), no },
  ] as (Todo | false)[]).filter((t): t is Todo => !!t));
</script>

{#if c.state === 'none'}
  <NoticeTile title="Ceph isn't set up" text="Ceph spreads guest disks over the disks of three or more nodes, so a node can fail without losing data." />
  <ListTile title="1. Install it on every node that takes part" pick={false} rows={nodes()} key={(n) => n.node!} cols={[
    { label: 'Node', get: (n) => ({ obj: { r: n } }) },
    { label: 'Ceph', get: (n) => { const st = c.node[n.node!]?.state; return isOff(n) ? 'off' : has(n.node!) ? 'installed' : st === 'missing' ? ['not installed', { text: 'Install…', run: () => install(n.node!, c), no: need('Sys.Console', `/nodes/${n.node}`) }] : c.node[n.node!] ? "couldn't be read" : '…'; } },
  ]} foot={[ready < 3 && ['Three nodes or more are best.', nodes().length < 3 && `This cluster has ${nodes().length}, so Ceph can't keep three copies on different nodes.`]]} />
  <NoticeTile width={300} title="2. Set it up" text={['Choose the network and start the first monitor.', first ? `Runs on ${first}.` : 'Install Ceph on a node first.']} buttons={[{ label: 'Set up…', run: () => setUp(first!), no, off: !first, look: 'main' }]} />
{:else if todo.length}
  <ListTile title="To finish the set-up" pick={false} summary="" sort="given" rows={todo} key={(t) => t.what} cols={[
    { label: 'What', get: (t) => [t.what, { small: t.reason, br: true }] },
    { label: 'Do', get: (t) => ({ text: t.label, run: t.run, no: t.no }) },
  ]} />
{/if}
