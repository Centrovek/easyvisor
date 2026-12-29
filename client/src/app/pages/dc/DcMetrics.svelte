<script lang="ts">
  // Stats export: metric servers that get every node's and guest's stats.
  import { Page, ListTile } from '../../tiles';
  import { need } from '../../../lib/rights.svelte';
  import { toggleMetric, delMetric } from '../../../lib/editors';
  import { addMetricServer, editMetricServer } from '../../../lib/metricforms';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';

  let ms = $state<any[] | null>(null);
  $effect(() => live(async () => { ms = (await kept<any[]>('/cluster/metrics/server')) ?? []; }));
  const T: Record<string, string> = { influxdb: 'InfluxDB', graphite: 'Graphite', opentelemetry: 'OpenTelemetry' };
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', '/'));
</script>

<Page title="Stats export" advanced sub="Sends CPU, memory, disk and network stats for every node and guest to an outside monitoring database, such as InfluxDB, Graphite or an OpenTelemetry collector."
  buttons={[{ label: '+ Server', run: () => addMetricServer(), no, look: 'main' }]}>
  <ListTile title="Servers" many={[{ label: 'Turn on', fits: (m) => !!m.disable, no: () => no, run: toggleMetric }, { label: 'Turn off', fits: (m) => !m.disable, no: () => no, run: toggleMetric }]} rows={ms} key={(m) => m.id ?? m.name} what="where stats are exported" path="/cluster/metrics/server" off={(m) => !!m.disable} cols={[
    { label: 'Name', get: (m) => m.id ?? m.name }, { label: 'Type', get: (m) => T[m.type] ?? m.type }, { label: 'Address', get: (m) => m.server + (m.port ? ':' + m.port : '') },
    { label: 'Status', get: (m) => ({ dot: m.disable ? 'w' : '', text: m.disable ? 'off' : 'sending' }) },
  ]} acts={(m) => ({ no, label: m.id ?? m.name, edit: () => editMetricServer(m), extra: [[m.disable ? '▶' : '⏸', m.disable ? 'Turn on' : 'Turn off', () => toggleMetric(m)]], del: () => delMetric(m) })}
    empty={{ title: 'Nothing is exported', text: 'Easyvisor keeps its own short history for the graphs, so this is only needed for a long-term monitoring database.' }} />
</Page>
