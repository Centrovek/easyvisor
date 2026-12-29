<script lang="ts">
  // Move one or several guests to another node (lib/migrate.svelte.ts): pick
  // the target, see what would happen to each guest, start, watch.
  import Modal from './Modal.svelte';
  import Obj from './Obj.svelte';
  import GuestPicker from './GuestPicker.svelte';
  import { untrack } from 'svelte';
  import { opt } from '../lib/api';
  import { nodes } from '../lib/cluster.svelte';
  import { ask } from '../lib/confirm.svelte';
  import { size } from '../lib/format';
  import { statusOf, dotChar } from '../lib/status';
  import { migration, closeMigrate, start, check, loadInfo, loadTarget, storesFor, isRoot, isCritical, HOW, type Info, type Target, type Opts } from '../lib/migrate.svelte';

  let target = $state('');
  let info = $state.raw<Info[] | null>(null);
  let tgt = $state.raw<Target | null>(null);
  let o = $state<Opts>({ storage: '', force: false, conntrack: true, root: false });
  let atOnce = $state('1');
  let maxWorkers = $state(0);
  let round = 0;

  const gs = $derived(migration.open ?? []);
  const from = $derived([...new Set(gs.map((g) => g.node!))]);
  const free = (n: { maxmem?: number; mem?: number }) => (n.maxmem ?? 0) - (n.mem ?? 0);
  const targets = $derived(nodes().filter((n) => n.status === 'online' && !(from.length === 1 && n.node === from[0])));

  $effect(() => {
    if (!migration.open) return;
    untrack(() => {
      o = { storage: '', force: false, conntrack: true, root: isRoot() };
      atOnce = '1';
      // the node with the most free memory, leaving out nodes in maintenance
      target = [...targets].sort((a, b) => Number(a.hastate === 'maintenance') - Number(b.hastate === 'maintenance') || free(b) - free(a))[0]?.node ?? '';
      opt<any>('/cluster/options').then((c) => { maxWorkers = +(c?.max_workers ?? 0); if (maxWorkers) atOnce = String(maxWorkers); });
    });
  });
  // everything below depends on the target, so read it again when that changes
  $effect(() => {
    const t = target;
    const list = migration.open;
    if (!list || !t) return;
    const mine = ++round;
    untrack(() => { info = null; tgt = null; o.storage = ''; });
    Promise.all([loadInfo(list, t), loadTarget(t)]).then(([i, n]) => { if (mine === round) { info = i; tgt = n; } });
  });

  const plans = $derived(info && tgt ? info.map((i) => ({ info: i, plan: check(i, tgt!, o) })) : null);
  const go = $derived((plans ?? []).filter((p) => !p.plan.blocked));
  const stores = $derived(tgt ? storesFor(tgt, (plans ?? []).filter((p) => p.plan.copies && !p.info.ha).map((p) => p.info.g)) : []);
  const copies = $derived(!!plans?.some((p) => p.plan.copies && !p.info.ha));
  const forceable = $derived(!!plans?.some((p) => p.plan.forceable));
  const conntrack = $derived(!!tgt?.conntrack && !!info?.some((i) => !i.ha && i.g.status === 'running' && i.pre?.['has-dbus-vmstate']));
  const need = $derived(go.filter((p) => p.plan.how !== 'offline').reduce((a, p) => a + (p.info.g.maxmem ?? 0), 0));
  /** Unknown when the user may not see the node's memory. */
  const room = $derived.by(() => { const n = nodes().find((x) => x.node === target); return n?.maxmem ? free(n) : Infinity; });

  const job = $derived(migration.view);
  const moved = $derived(job?.steps.filter((s) => s.state === 'done').length ?? 0);
  const n = (c: number) => `${c} guest${c === 1 ? '' : 's'}`;

  async function submit() {
    if (!go.length) return;
    const moves = go, to = target, many = +atOnce || 1;
    const crit = moves.filter((m) => m.plan.how === 'restart' && isCritical(m.info.g));
    if (crit.length && !(await ask({ level: 'typed', name: to, title: `Restart ${crit.length === 1 ? crit[0].info.g.name : n(crit.length)} on ${to}?`, ok: 'Migrate',
      body: 'Containers restart when they move. Type the target node’s name, since critical ones are included.', facts: crit.map((m) => ({ k: 'w' as const, t: `Tagged critical: ${m.info.g.name}` })) }))) return;
    start(to, moves, many);
  }
</script>

{#if job}
  <Modal title="Migrate" onclose={closeMigrate}>
    {#snippet heading()}{job.finished ? `${moved} of ${job.steps.length} moved to` : 'Moving to'} <Obj node={job.target} />{/snippet}
        <ul>
          {#each job.steps as s (s.g.id)}
            <li><div class="line"><span><Obj vmid={s.g.vmid} label={s.g.name} /></span><span class="st {s.state}">{{ waiting: 'waiting', moving: 'moving…', done: '✓ moved', failed: '✗ didn’t move', skipped: 'not started' }[s.state]}</span></div>
              {#if s.msg}<small class="b">{s.msg}</small>{/if}</li>
          {/each}
        </ul>
        {#if !job.finished}<p class="d-mute">You can close this box and keep working.{job.steps.some((s) => s.state === 'waiting') ? ' Keep Easyvisor open until the last guest has started moving.' : ''} Progress and logs are in Tasks.</p>{/if}
    {#snippet left()}{#if !job.finished && job.steps.some((s) => s.state === 'waiting')}<button type="button" class="btn g" disabled={job.stop} onclick={() => (job.stop = true)}>{job.stop ? 'Stopping after the current ones' : 'Don’t start the rest'}</button>{/if}{/snippet}
    {#snippet actions()}<button type="button" class="btn" onclick={closeMigrate}>Close</button>{/snippet}
  </Modal>
{:else if migration.pick && !migration.open}
  <GuestPicker pick={migration.pick} onNext={(l) => (migration.open = l)} onCancel={closeMigrate} />
{:else if migration.open}
  <Modal title="Migrate" onclose={closeMigrate} onsubmit={submit} guard={!!migration.pick} touched>
    {#snippet heading()}Migrate {#if gs.length === 1}<Obj vmid={gs[0].vmid} label={gs[0].name} />{:else}{n(gs.length)}{/if}{/snippet}
          <p class="d-mute">From {#each from as f, i (f)}{i ? ', ' : ''}<Obj node={f} />{/each} to {from.length > 1 ? 'one' : 'another'} node.</p>
          {#if !targets.length}<div class="note">No other node is online.</div>
          {:else}
            <div class="d-grid">
              <label class="d-fld"><span>Move to</span>
                <select bind:value={target}>{#each targets as t (t.node)}<option value={t.node}>{dotChar(statusOf(t))} {t.node}{t.maxmem ? ` · ${size(free(t))} memory free` : ''}</option>{/each}</select></label>
              {#if gs.length > 1}<label class="d-fld"><span>At once</span>
                <select bind:value={atOnce}>{#each [...new Set([1, 2, 3, 4, 8, ...(maxWorkers ? [maxWorkers] : [])])].sort((a, b) => a - b) as c (c)}<option value={String(c)}>{c}</option>{/each}</select></label>{/if}
              {#if copies}<label class="d-fld"><span>Target storage</span>
                <select bind:value={o.storage}><option value="">Same as now</option>{#each stores as s (s.storage)}<option value={s.storage}>{s.storage} · {size(s.avail)} free</option>{/each}</select>
                <small>For disks that have to be copied. Shared storage stays as it is.</small></label>{/if}
              {#if conntrack}<label class="d-chk d-wide"><input type="checkbox" bind:checked={o.conntrack} /><span>Keep open network connections<small>Hands over the firewall’s connection tracking</small></span></label>{/if}
              {#if forceable}<label class="d-chk d-wide"><input type="checkbox" bind:checked={o.force} /><span>Move even with local devices<small>The VM won’t start on the new node without the same devices</small></span></label>{/if}
            </div>
            {#if plans}
              <ul>
                {#each plans as p (p.info.g.id)}
                  <li><div class="line"><span><Obj r={p.info.g} /></span><span class="st {p.plan.blocked && !p.plan.already ? 'failed' : ''}">{p.plan.already ? 'already there' : (from.length > 1 ? `from ${p.info.g.node} · ` : '') + (p.plan.blocked ? 'can’t move' : HOW[p.plan.how])}{p.info.ha ? ' · by HA' : ''}</span></div>
                    {#each p.plan.notes as f, i (i)}<small class={f.k ?? ''}>{f.t}</small>{/each}</li>
                {/each}
              </ul>
              {#if need > room}<div class="note">These guests can use up to {size(need)} of memory, but {target} has {size(Math.max(0, room))} free.</div>{/if}
            {:else}<p class="d-mute">Checking what can move…</p>{/if}
          {/if}
    {#snippet actions()}
      <button type="button" class="btn g" onclick={closeMigrate}>Cancel</button>
      {#if migration.pick}<button type="button" class="btn g" onclick={() => (migration.open = null)}>Back</button>{/if}
      <button type="submit" class="btn" disabled={!go.length}>{gs.length === 1 || !plans ? 'Migrate' : go.length < gs.length ? `Migrate ${go.length} of ${gs.length}` : `Migrate ${go.length}`}</button>
    {/snippet}
  </Modal>
{/if}

<style>
  ul { list-style: none; margin: 12px 0; padding: 0; }
  li { padding: 7px 0; border-bottom: 1px solid var(--row-line); }
  .line { display: flex; justify-content: space-between; gap: 12px; }
  .st { color: var(--mute); font-size: var(--fs-sm); }
  .st.done { color: var(--ok-text); }
  .st.failed { color: var(--bad-text); }
  li small { display: block; padding-left: 16px; margin-top: 2px; overflow-wrap: anywhere; }
  li small.w { color: var(--warn-text); }
  li small.b { color: var(--bad-text); }
</style>
