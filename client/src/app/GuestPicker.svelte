<script lang="ts">
  // First step of a migration started from a dashboard: choose guests from any
  // node, one by one or a whole node at once.
  import Modal from './Modal.svelte';
  import Obj from './Obj.svelte';
  import { guests, isOff, nodes, type Res } from '../lib/cluster.svelte';
  import { size } from '../lib/format';
  import { pickGroups, isCt, type Only } from '../lib/migrate.svelte';

  let { pick, onNext, onCancel }: { pick: { only: Only; ids: string[] }; onNext: (gs: Res[]) => void; onCancel: () => void } = $props();

  const KINDS: [Only, string][] = [['all', 'All'], ['run', 'Running'], ['vm', 'VMs'], ['ct', 'Containers']];
  let q = $state('');

  const groups = $derived(pickGroups(guests(), nodes(), pick.only, q));
  const shown = $derived(new Set(groups.flatMap((x) => x.guests.map((g) => g.id))));
  const movable = $derived(pickGroups(guests(), nodes(), 'all', '').flatMap((x) => x.guests));
  const picked = $derived(movable.filter((g) => pick.ids.includes(g.id)));
  const hidden = $derived(picked.filter((g) => !shown.has(g.id)).length);
  const offline = $derived(nodes().filter(isOff));
  const silent = $derived(nodes().filter((n) => !isOff(n) && n.status !== 'online'));

  const set = (gs: Res[], on: boolean) => {
    const ids = new Set(pick.ids);
    for (const g of gs) on ? ids.add(g.id) : ids.delete(g.id);
    pick.ids = [...ids];
  };
  const count = (gs: Res[]) => gs.filter((g) => pick.ids.includes(g.id)).length;
</script>

<Modal title="Migrate guests" onclose={onCancel} onsubmit={() => { if (picked.length) onNext(picked.map((g) => ({ ...g }))); }} guard={picked.length > 0} touched>
  <p class="d-mute">Choose guests from any node. Next, you pick the node they all move to.</p>
  <div class="filters">
    {#each KINDS as [k, label] (k)}<button type="button" class="chip" class:on={pick.only === k} aria-pressed={pick.only === k} onclick={() => (pick.only = k)}>{label}</button>{/each}
    <input type="search" placeholder="Name, ID, tag, pool or node" aria-label="Find guests" bind:value={q} />
  </div>
  <div class="list">
    {#each groups as x (x.node)}
      {@const c = count(x.guests)}
      <label class="line node"><input type="checkbox" checked={c === x.guests.length} indeterminate={c > 0 && c < x.guests.length} onchange={(e) => set(x.guests, e.currentTarget.checked)} aria-label="Select all shown on {x.node}" /><span class="name"><Obj node={x.node} /></span><span class="mute">{c} of {x.guests.length} selected</span></label>
      {#each x.guests as g (g.id)}
        <label class="line"><input type="checkbox" checked={pick.ids.includes(g.id)} onchange={(e) => set([g], e.currentTarget.checked)} aria-label="Select {g.name}" /><span class="name"><Obj r={g} plain /></span><span class="mute">{isCt(g) ? 'Container' : 'VM'} {g.vmid} · {size(g.maxmem)}{g.status === 'running' ? '' : ` · ${g.status}`}</span></label>
      {/each}
    {:else}<p class="d-mute">No guests match.</p>{/each}
  </div>
  {#if offline.length}<p class="d-mute">Not listed: guests on {offline.map((n) => n.node).join(', ')}, which {offline.length > 1 ? 'are' : 'is'} offline.</p>{/if}
  {#if silent.length}<p class="d-mute">Not listed: guests on {silent.map((n) => n.node).join(', ')}, because Proxmox doesn't know {silent.length > 1 ? 'the state of these nodes' : 'the state of this node'}.</p>{/if}
  {#snippet left()}<span>{picked.length} selected{hidden ? `, ${hidden} not shown by the filter` : ''}</span>{#if picked.length}<button type="button" class="d-lnk" onclick={() => (pick.ids = [])}>Clear</button>{/if}{/snippet}
  {#snippet actions()}
    <button type="button" class="btn g" onclick={onCancel}>Cancel</button>
    <button type="submit" class="btn" disabled={!picked.length}>Next</button>
  {/snippet}
</Modal>

<style>
  .mute { color: var(--mute); font-size: var(--fs-sm); }
  .filters { margin-bottom: 8px; }
  .chip { border: 0; color: var(--text); font: inherit; font-size: 12px; }
  .list { margin-bottom: 10px; border-top: 1px solid var(--row-line); }
  .line { display: flex; align-items: center; gap: 10px; padding: 6px 4px 6px 22px; border-bottom: 1px solid var(--row-line); cursor: pointer; }
  .line input { margin: 0; }
  .line:hover { background: var(--row-hover); }
  .line.node { padding-left: 4px; background: var(--panel2); font-weight: 600; }
  .line.node .mute { font-weight: 400; }
  .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
