<script lang="ts">
  // Dashboard: what needs attention, the datacenter at a glance, nodes, guests,
  // Ceph and recent tasks. Each widget is a tile (app/Widget.svelte); the layout can be edited (pencil).
  import { needNew, needSome } from '../../lib/rights.svelte';
  import { NoticeTile, Page } from '../tiles';
  import { createVm, createCt } from '../../lib/creators';
  import { createFromTemplate } from '../../lib/clone';
  import { cluster } from '../../lib/cluster.svelte';
  import { follow } from '../../lib/livefeed.svelte';
  import { Overview } from '../../lib/overview.svelte';
  import { watchFree } from '../../lib/storagefree.svelte';
  import { powerAllForm } from '../../lib/powerall';
  import { dashTiles, firstLayout, isLive, readLayout, saveLayout, TITLE, type Dash } from '../widgets';
  import Arrange from '../Arrange.svelte';
  import Library from '../Library.svelte';
  import LiveControls from '../LiveControls.svelte';
  import MigrateGuests from '../MigrateGuests.svelte';
  import Widget from '../Widget.svelte';

  // One page, three dashboards: Hypervisors, VMs and Containers, each with its own saved layout.
  let { kind = 'hv' }: { kind?: Dash } = $props();
  // svelte-ignore state_referenced_locally
  const GT: 'qemu' | 'lxc' | null = kind === 'vm' ? 'qemu' : kind === 'ct' ? 'lxc' : null;
  // svelte-ignore state_referenced_locally
  const W = dashTiles(kind);

  const o = new Overview();
  watchFree(() => o.storage);
  $effect(() => o.start());
  $effect(() => { if (GT) return o.startBackups(); });
  $effect(() => { if (layout.some(([k]) => k === 'top')) return follow(); });

  // Editable layout: [widget, smallest width in pixels], kept in this browser.
  // svelte-ignore state_referenced_locally
  let layout = $state(readLayout(kind));
  let editing = $state(false);
  let lib = $state(false);
  const change = (f: () => void) => { f(); saveLayout(kind, layout); };
  const firstLive = $derived(layout.find(([k]) => isLive(k))?.[0]);
  const tpls = $derived(o.templates.some((t) => t.type === GT));
  const count = $derived(o.clusterName ? o.nodeCount : o.nodes.length);
</script>

<Page title={TITLE[kind]} live sub={`${o.clusterName ? `Cluster “${o.clusterName}” · ${count} node${count === 1 ? '' : 's'}` : o.statusOk ? 'Single node' : `${count} node${count === 1 ? '' : 's'}`}${o.version ? ` · Proxmox VE ${o.version}` : ''}`}
  buttons={editing ? [{ label: '+ Add a tile', run: () => (lib = true) }, { label: 'Reset', run: () => change(() => (layout = firstLayout(kind))) }, { label: 'Done', run: () => { editing = false; lib = false; }, look: 'main' }] : [
    { label: 'Start or stop many…', run: () => powerAllForm(kind), no: needSome('VM.PowerMgmt') },
    GT && tpls && { label: '+ From template', run: () => createFromTemplate({ type: GT }), no: needSome('VM.Clone') || needNew() },
    kind === 'vm' && { label: '+ Create VM', run: () => createVm(), no: needNew(), look: 'main' }, kind === 'ct' && { label: '+ Create container', run: () => createCt(), no: needNew(), look: 'main' }]}>
  {#snippet head()}{#if !editing}{#if firstLive}<LiveControls />{/if}<button class="ibtn" title="Edit dashboard layout" aria-label="Edit dashboard layout" onclick={() => (editing = true)}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button><MigrateGuests {kind} />{/if}{/snippet}
  {#if editing}<NoticeTile text="Drag tiles or use the arrows. Changes are kept as you go." />{/if}
  {#if !o.loaded}<NoticeTile kind={cluster.failed ? 'warn' : 'info'} text={cluster.failed ? "Can't get data from Proxmox. Trying again every 5 seconds." : 'Loading…'} />
  {:else}
    <Arrange {editing} items={layout.map(([k, w]) => ({ id: k, w, name: W[k].t }))} move={(from, to) => change(() => { const [m] = layout.splice(from, 1); layout.splice(to, 0, m); })} width={(i, w) => change(() => { layout[i][1] = w; })} remove={(i) => change(() => { layout.splice(i, 1); })}>
      {#snippet tile(i)}<Widget {o} k={layout[i][0]} {kind} note={firstLive === layout[i][0]} />{/snippet}
    </Arrange>
  {/if}
</Page>
{#if lib}<Library groups={[{ tiles: W }]} used={layout.map(([k]) => k)} add={(k) => change(() => { layout.push([k, W[k].s]); })} close={() => (lib = false)} />{/if}
