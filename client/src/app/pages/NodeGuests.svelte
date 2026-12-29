<script lang="ts">
  // A node's Guests: filter, open, and start, shut down, restart or migrate
  // several at once (lib/powermany.ts).
  import { need, needNew } from '../../lib/rights.svelte';
  import { ListTile, NoticeTile, Page } from '../tiles';
  import { createVm, createCt } from '../../lib/creators';
  import { cluster, guests } from '../../lib/cluster.svelte';
  import { guestCols, guestPage } from '../columns';
  import { guestMany } from '../../lib/powermany';
  import { migration, showJob, stepsDone, stepsOver } from '../../lib/migrate.svelte';
  import { createFromTemplate } from '../../lib/clone';
  import { templates } from '../../lib/cluster.svelte';

  let { node }: { node: string } = $props();

  const key = (g: { type: string; vmid?: number }) => `${g.type}:${g.vmid}`;
  const mine = $derived(guests().filter((g) => g.node === node));
  const tpls = $derived(templates().filter((g) => g.node === node));
</script>

<Page title={['Guests on', { obj: { node } }]} {node} buttons={[!!templates().length && { label: '+ From template', run: () => createFromTemplate({ node }), no: needNew() }, { label: '+ Create container', run: () => createCt(node), no: needNew() }, { label: '+ Create VM', run: () => createVm(node), no: needNew(), look: 'main' }]}>
  {#each migration.jobs.filter((j) => j.steps.some((s) => s.from === node)) as j (j)}<NoticeTile kind={j.finished ? 'ok' : 'info'} text={j.finished ? [`${stepsDone(j)} of ${j.steps.length} moved to`, { obj: { node: j.target } }] : ['Moving to', { obj: { node: j.target } }, `${stepsOver(j)} of ${j.steps.length} done`]} buttons={[{ label: 'Show', run: () => showJob(j) }]} />{/each}
  <ListTile title="Guests" pin={{ k: 'glist', which: { by: 'node', v: [node] }, cols: ['cpu', 'memoryShare', 'uptime'] }} rows={cluster.loaded ? [...mine, ...tpls] : null} {key} link={guestPage} many={guestMany()} search={1}
    filters={[['Running', (g) => g.status === 'running'], ['VMs', (g) => g.type === 'qemu' && !g.template], ['Containers', (g) => g.type === 'lxc' && !g.template], ['Templates', (g) => !!g.template]]} cols={guestCols('name', 'type', 'cpu', 'memory', 'disk', 'uptime', 'ha', 'tags')} empty={{ title: need('VM.Audit', '/vms') ? 'No guests that you can see on this node' : 'No guests on this node' }} />
</Page>
