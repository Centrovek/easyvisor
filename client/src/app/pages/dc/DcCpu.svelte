<script lang="ts">
  // Custom CPU models, and whether the nodes' processors differ (which decides
  // whether VMs with CPU type "host" can live-migrate).
  import { Page, ListTile, NoticeTile } from '../../tiles';
  import { denied, need } from '../../../lib/rights.svelte';
  import { delCpuModel } from '../../../lib/editors';
  import { addCpuModel, editCpuModel } from '../../../lib/cpuforms';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { guests, cluster, refresh } from '../../../lib/cluster.svelte';
  import { onlineNodes } from './common';

  let models = $state<any[] | null>(null);
  let cpus = $state<[string, string][]>([]);
  let hostCpu = $state<string[]>([]);
  $effect(() => live(async () => {
    if (!cluster.loaded) await refresh(); // which nodes there are isn't known yet when the page is opened directly
    const [m, c, v] = await Promise.all([
      kept<any[]>('/cluster/qemu/custom-cpu-models'),
      Promise.all(onlineNodes().map(async (n) => [n, (await kept<any>(`/nodes/${n}/status`))?.cpuinfo?.model ?? '?'] as [string, string])),
      Promise.all(guests().filter((g) => g.type === 'qemu').slice(0, 60).map(async (g) => [g.name ?? String(g.vmid), (await kept<any>(`/nodes/${g.node}/qemu/${g.vmid}/config`))?.cpu] as [string, any])),
    ]);
    models = m ?? []; cpus = c;
    hostCpu = v.filter(([, cpu]) => String(cpu ?? '').split(',')[0].replace(/^cputype=/, '') === 'host').map(([n]) => n);
  }));
  const kinds = $derived(new Set(cpus.map(([, m]) => m).filter((m) => m !== '?')).size);
</script>

<Page title="Custom CPU models" advanced buttons={[{ label: '+ Model', run: () => addCpuModel(), no: need('Mapping.Modify', '/mapping/cpu'), look: 'main' }]}>
  <ListTile title="Models" what="the CPU models" path="/cluster/qemu/custom-cpu-models" rows={models} key={(m) => m.cputype} cols={[
    { label: 'Model', get: (m) => m.cputype }, { label: 'Based on', get: (m) => m['reported-model'], search: true }, { label: 'Flags', get: (m) => m.flags && { mono: m.flags } },
  ]} acts={(m) => ({ no: need('Mapping.Modify', `/mapping/cpu/${m.cputype.replace(/^custom-/, '')}`), label: m.cputype, edit: () => editCpuModel(m), del: () => delCpuModel(m) })}
    empty={{ title: `No custom CPU models${need('Mapping.Audit|Mapping.Modify|Mapping.Use', '/mapping/cpu') ? ' that you can see' : ''}`, text: 'Define one to expose a fixed set of CPU features to guests, so they can migrate between nodes with different processors.' }} />
  {#if kinds > 1}<NoticeTile kind="warn" title="Your nodes have {kinds} different processors" text={[hostCpu.length > 0 && `${hostCpu.join(', ')} use${hostCpu.length === 1 ? 's' : ''} CPU type “host” and may not live-migrate between them.`, 'A custom model (or a generic type such as x86-64-v3) lets VMs move freely.']} />
  {:else if cpus.length && cpus.every(([, m]) => m !== '?')}<NoticeTile kind="ok" text={`All nodes have the same processor${hostCpu.length ? `, so VMs using CPU type “host” (${hostCpu.join(', ')}) can live-migrate between them` : ''}.`} />{/if}
  {#if models === null || cpus.length}<ListTile title="Processors" pick={false} rows={models && cpus} key={([n]) => n} cols={[
    { label: 'Node', get: ([node]) => ({ obj: { node } }) }, { label: 'Processor', get: ([n, m]) => (m !== '?' ? m : denied(`/nodes/${n}/status`) ? 'you may not see it' : 'unknown') },
  ]} />{/if}
</Page>
