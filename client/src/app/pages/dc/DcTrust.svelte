<script lang="ts">
  // Nodes & trust: can the node Easyvisor talks to reach every other node
  // through the cluster API?
  import { Page, MatrixTile, NoticeTile, joined } from '../../tiles';
  import { opt } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';

  let nodes = $state<any[] | null>(null);
  let ok = $state<Record<string, { v: boolean; ms: number }>>({});
  $effect(() => live(async () => {
    const st = await opt<any[]>('/cluster/status');
    if (!st) return;
    const ns = st.filter((x) => x.type === 'node').sort((a, b) => a.name.localeCompare(b.name));
    const r = await Promise.all(ns.map(async (n) => { const t0 = performance.now(); const v = n.online ? await opt(`/nodes/${n.name}/version`) : null; return [n.name, { v: !!v, ms: Math.round(performance.now() - t0) }] as const; }));
    ok = Object.fromEntries(r); nodes = ns;
  }));
  const local = $derived(nodes?.find((n) => n.local)?.name);
  const cell = (a: string, b: string): { text: string; state: 'ok' | 'no' | 'mute' | 'self'; title?: string } => {
    if (a === b) return { text: '—', state: 'self' };
    if (a !== local) return { text: '·', state: 'mute', title: 'Not checked: Easyvisor talks to another node' };
    return ok[b]?.v ? { text: '✓', state: 'ok', title: `API forwarded in ${ok[b].ms} ms` } : { text: nodes?.find((n) => n.name === b)?.online ? 'no answer' : 'offline', state: 'no' };
  };
  const bad = $derived((nodes ?? []).filter((n) => n.name !== local && !ok[n.name]?.v));
</script>

<Page title="Nodes & trust" advanced sub={['Checks API forwarding from', local ? { obj: { node: local } } : 'this node', '(the node Easyvisor talks to) to every other node.']}>
  <MatrixTile title="Who reaches whom" nodes rows={nodes && nodes.map((n) => n.name)} cols={(nodes ?? []).map((n) => n.name)} what="which nodes the cluster has" path="/cluster/status" {cell} />
  {#if nodes}{#if bad.length}<NoticeTile kind="bad" text={[{ obj: { node: local } }, "can't reach", joined(bad.map((n) => ({ obj: { node: n.name } }))), 'through the cluster API.']} />
  {:else}<NoticeTile kind="ok" text={[{ obj: { node: local } }, "reaches every node through the cluster API."]} />{/if}{/if}
</Page>
