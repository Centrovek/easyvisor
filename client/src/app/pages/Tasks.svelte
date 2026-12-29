<script lang="ts">
  // Tasks: every Proxmox task on all nodes. Polls every second while
  // anything is running or right after a change, every 5 seconds otherwise
  //. Click a row for its log.
  import { need } from '../../lib/rights.svelte';
  import { ListTile, Page } from '../tiles';
  import { taskCols } from '../columns';
  import { opt, onWrite, taskOk } from '../../lib/api';
  import { awake } from '../../lib/cluster.svelte';
  import { ROUTINE } from '../../lib/format';
  import { olderTasks, openTaskLog, type Task } from '../../lib/logview.svelte';

  let tasks = $state<Task[]>([]);
  let loaded = $state(false);
  let hideRoutine = $state(true);
  let busyUntil = 0;

  async function load() {
    const l = await opt<Task[]>('/cluster/tasks');
    if (l) {
      tasks = l.sort((a, b) => b.starttime - a.starttime);
      loaded = true;
    }
  }

  /** Tasks from before the ones Proxmox keeps in its cluster-wide list, read from each node when asked. */
  let older = $state<Task[]>([]);
  let next = $state<number | null>(Infinity);
  let reading = $state(false);
  async function loadOlder() {
    reading = true;
    const r = await olderTasks(awake(), next === Infinity ? Date.now() / 1000 : next!);
    const have = new Set(older.map((t) => t.upid));
    older = [...older, ...r.tasks.filter((t) => !have.has(t.upid))];
    next = r.next; reading = false;
  }
  const all = $derived.by(() => { const have = new Set(tasks.map((t) => t.upid)); return older.length ? [...tasks, ...older.filter((t) => !have.has(t.upid))].sort((a, b) => b.starttime - a.starttime) : tasks; });

  const shown = $derived(all.filter((t) => !hideRoutine || !ROUTINE.has(t.type)));
  const routine = $derived(all.filter((t) => ROUTINE.has(t.type)).length);

  $effect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stop = false;
    const tick = async () => {
      await load();
      if (stop) return;
      timer = setTimeout(tick, tasks.some((t) => !t.endtime) || Date.now() < busyUntil ? 1000 : 5000);
    };
    tick();
    const off = onWrite(() => { busyUntil = Date.now() + 15000; load(); });
    return () => { stop = true; clearTimeout(timer); off(); };
  });
</script>

<Page title="Tasks" live toggles={[{ label: `Hide routine (${routine})`, on: hideRoutine, set: (on) => (hideRoutine = on) }]}
  sub={need('Sys.Audit', '/nodes') ? 'The tasks you started, and those on nodes you have Sys.Audit on. Updates every second while something is running.' : 'Every Proxmox task on all nodes. Updates every second while something is running.'}>
  <ListTile title="All nodes" pin={{ k: 'tasks' }} what="the tasks" path="/cluster/tasks" rows={loaded ? shown : null} key={(t) => t.upid} sort="given" search={1} onRow={openTaskLog} filters={[['Running', (t) => !t.endtime], ['Failed', (t) => !!t.endtime && !taskOk(t.status)]]} cols={taskCols('name', 'guest', 'when', 'node', 'user', 'took', 'result')} empty={{ title: 'No tasks' }} buttons={[next !== null && { label: reading ? 'Loading…' : 'Load older tasks', run: loadOlder, off: reading }]} foot={[next === null && "That's every task the nodes still have."]} />
</Page>
