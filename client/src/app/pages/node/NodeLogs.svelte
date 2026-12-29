<script lang="ts">
  // A node's tasks and system log, with an errors-only filter, search, dates
  // and older entries. Click a task for its log.
  import { Buttons, ListTile, LogTile, Page } from '../../tiles';
  import { taskCols } from '../../columns';
  import { need } from '../../../lib/rights.svelte';
  import { opt } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { openTaskLog } from '../../../lib/logview.svelte';
  import { journalQuery, readJournal } from '../../../lib/journal';
  import { ROUTINE } from '../../../lib/format';

  let { node }: { node: string } = $props();
  let tasks = $state<any[] | null>(null);
  let syslog = $state<string[]>([]);
  /** Where the lines before the shown ones start; undefined when there are none to ask for. */
  let before = $state<string | undefined>();
  let moreTasks = $state(true);
  let from = $state('');
  let to = $state('');
  let reading = $state(false);
  /** Older entries were loaded, so the page no longer refreshes under the reader. */
  let deep = false;
  let mode = $state('tasks');

  const ok = (t: any) => !t.status || t.status === 'OK' || String(t.status).startsWith('WARNINGS');
  const hm = (t: number) => { const d = new Date(t * 1000), n = new Date(); const tm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); return d.toDateString() === n.toDateString() ? tm : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + tm; };
  // routine tasks would drown the others
  const shownTasks = $derived(tasks && tasks.filter((t) => !ROUTINE.has(t.type)));
  const lines = $derived(syslog.map((t, i) => ({ t, n: i - syslog.length })).reverse());

  const day = (d: string, end: boolean) => Math.floor(new Date(`${d}T${end ? '23:59:59' : '00:00:00'}`).getTime() / 1000);
  const PAGE = 200;
  const taskUrl = (start: number) => `/nodes/${node}/tasks?limit=${PAGE}&start=${start}&source=all${from ? `&since=${day(from, false)}` : ''}${to ? `&until=${day(to, true)}` : ''}`;
  async function load() {
    if (deep) return;
    const asked = from + to;
    const [t, s] = await Promise.all([opt<any[]>(taskUrl(0)), opt<any>(`/nodes/${node}/journal?${journalQuery({ from, to })}`)]);
    if (deep || asked !== from + to) return;
    const j = readJournal(s);
    tasks = t ?? []; moreTasks = (t ?? []).length >= PAGE;
    syslog = j.lines; before = from || to ? undefined : j.first;
  }
  async function older() {
    deep = true; reading = true;
    if (mode === 'tasks') {
      const t = (await opt<any[]>(taskUrl(tasks!.length))) ?? [];
      const have = new Set(tasks!.map((x) => x.upid));
      tasks = [...tasks!, ...t.filter((x) => !have.has(x.upid))]; moreTasks = t.length >= PAGE;
    } else {
      const j = readJournal(await opt<any>(`/nodes/${node}/journal?${journalQuery({ before })}`));
      const last = syslog[0]; // older Proxmox repeats the line at the cursor
      syslog = [...(j.lines.at(-1) === last ? j.lines.slice(0, -1) : j.lines), ...syslog];
      before = j.lines.length > 1 && j.first !== before ? j.first : undefined;
    }
    reading = false;
  }
  function again() { deep = false; tasks = null; load(); }

  $effect(() => live(load));
</script>

{#snippet days()}
  <label class="day">From <input type="date" max={to || undefined} bind:value={from} onchange={again} /></label>
  <label class="day">to <input type="date" min={from || undefined} bind:value={to} onchange={again} /></label>
  {#if from || to}<Buttons small list={[{ label: 'Newest', run: () => { from = ''; to = ''; again(); } }]} />{/if}
{/snippet}

<Page title="Logs" {node} tabs={[['tasks', 'Tasks'], ['sys', 'System log']]} bind:tab={mode}
  sub={mode === 'tasks' && need('Sys.Audit', `/nodes/${node}`) && ['Only the tasks you started.', `${need('Sys.Audit', `/nodes/${node}`).replace(/\.$/, '')} to see everyone's.`]}>
  {#if mode === 'tasks'}
    <ListTile title="Tasks" what="the tasks" path={`/nodes/${node}/tasks`} rows={shownTasks} key={(t) => t.upid} sort="given" onRow={(t) => openTaskLog({ ...t, node })} actions={days} search={1} filters={[['Errors only', (t) => !!t.endtime && !ok(t)]]} cols={taskCols('name', 'guest', ['when', { get: (t) => ({ text: t.endtime ? hm(t.starttime) : 'now', title: new Date(t.starttime * 1000).toLocaleString() }) }], 'user', 'took', 'result', 'upid')} empty={{ title: from || to ? 'Nothing here in these days' : 'Nothing here' }} buttons={[!!tasks?.length && moreTasks && { label: reading ? 'Loading…' : 'Load older tasks', run: older, off: reading }]} />
  {:else}
    <LogTile title="System log" lines={tasks && lines} errors what="the system log" path={`/nodes/${node}/journal`} bar={days} older={before ? older : undefined} {reading} empty={{ title: from || to ? 'Nothing here in these days' : 'Nothing here' }} />
  {/if}
</Page>

<style>
  .day { display: flex; align-items: center; gap: 6px; color: var(--mute); font-size: var(--fs-sm); }
  .day input { background: var(--panel2); border: 1px solid var(--line); color: var(--text); border-radius: var(--r-sm); font: inherit; padding: 3px 6px; }
</style>
