<script lang="ts">
  // The dock's Tasks tab: the latest tasks, routine ones hidden, newest
  // first. Polls every second while anything is running, every 5 s otherwise.
  import { tagsHere } from '../lib/tags.svelte';
  import Obj from './Obj.svelte';
  import CellView from './tiles/CellView.svelte';
  import { opt, onWrite, taskOk } from '../lib/api';
  import { ago, taskName, ROUTINE } from '../lib/format';
  import { guestCell, ofGuest, openTaskLog, type Task } from '../lib/logview.svelte';
  import Pager from './Pager.svelte';

  let tasks = $state<Task[]>([]);
  let hideRoutine = $state(true);
  let page = $state(0);
  // As many rows per page as fit the pane: its height minus the header and
  // the pager, divided by one row's height.
  let boxH = $state(0);
  let lineH = $state(16);
  const rowH = $derived(lineH + 11);
  // A hidden tab measures 0: keep the last good numbers then.
  let goodRow = 27;
  const PER = $derived.by(() => {
    if (lineH > 5) goodRow = rowH;
    return boxH > 0 ? Math.max(3, Math.floor((boxH - 31 - 46) / goodRow)) : 25;
  });
  let busyUntil = 0;

  const all = $derived(tasks.filter((t) => !hideRoutine || !ROUTINE.has(t.type)));
  const pages = $derived(Math.max(1, Math.ceil(all.length / PER)));
  const shown = $derived(all.slice(page * PER, page * PER + PER));
  $effect(() => { if (page >= pages) page = pages - 1; });

  $effect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const l = await opt<Task[]>('/cluster/tasks');
      if (l) tasks = l.sort((a, b) => b.starttime - a.starttime);
      if (!stop) timer = setTimeout(tick, tasks.some((t) => !t.endtime) || Date.now() < busyUntil ? 1000 : 5000);
    };
    tick();
    const off = onWrite(() => (busyUntil = Date.now() + 15000));
    return () => { stop = true; clearTimeout(timer); off(); };
  });
  // the node stands at the end of the line
  tagsHere({ beside: () => ['node'] });
</script>

<div class="dt" bind:clientHeight={boxH}>
  <div class="top"><label class="sw"><input type="checkbox" bind:checked={hideRoutine} onchange={() => (page = 0)} /><span></span>Hide routine</label><span style="flex:1"></span><small>updates live</small></div>
  <div class="list" class:full={shown.length === PER}>
  {#each shown as t (t.upid)}
    <button class="row" onclick={() => openTaskLog(t)}>
      <span class="dot {!t.endtime ? 'u' : taskOk(t.status) ? '' : 'b'}"></span>
      <span class="what" bind:offsetHeight={lineH}>{t.endtime ? '' : '⟳ '}{taskName(t.type)}{#if t.id && !ofGuest(t)}<span class="mute gap">{t.id}</span>{/if}</span>
      <span class="mute guest">{#if ofGuest(t)}<CellView c={guestCell(t)} />{/if}</span>
      <span class="mute"><Obj node={t.node} /></span><span class="mute when">{ago(t.starttime)}</span>
    </button>
  {:else}<div class="mute" style="padding:10px">No tasks</div>{/each}
  </div>
  {#if pages > 1}<div class="pg"><Pager bind:page {pages} total={all.length} per={PER} /></div>{/if}
</div>

<style>
  .dt { flex: 1; min-height: 0; height: 100%; display: flex; flex-direction: column; font: 13px system-ui, sans-serif; color: var(--text); }
  .top { display: flex; align-items: center; gap: 8px; padding: 6px 12px; border-bottom: 1px solid var(--line); position: sticky; top: 0; background: var(--bg); }
  .list { display: flex; flex-direction: column; }
  /* A full page spreads its rows over the spare height, so there's no gap
     at the bottom until resizing adds or removes a row. */
  .list.full { flex: 1; }
  .list.full { min-height: 0; overflow: hidden; }
  .list.full .row { flex: 1 1 0; min-height: 0; }
  .row { display: flex; align-items: center; gap: 8px; width: 100%; padding: 5px 12px; background: none; border: 0; border-bottom: 1px solid var(--row-line); color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .row:hover { background: var(--row-hover); }
  .what, .guest { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mute { color: var(--mute); }
  .pg { padding: 6px 12px; color: var(--mute); margin-top: auto; }
  .gap { margin-left: 6px; }
  .when { width: 80px; text-align: right; }
</style>
