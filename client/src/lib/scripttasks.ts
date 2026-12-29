// The Proxmox tasks of community scripts.
import { opt, taskOk } from './api';
import type { Task } from './logview.svelte';

export const isScript = (t: Task) => t.type === 'csinstall' || t.type === 'csupdate';

const COPY = /^(pull|push)_file$/;
const STEP = /^vz(start|stop|shutdown|reboot|destroy)$/;

/**
 * The tasks whose failure is worth telling. Proxmox only lists the newest tasks of a node, so an
 * installation can be gone from the list while its steps are still there. So these are left out too:
 * copies of a file, which only commands and scripts make, and starting, stopping or
 * destroying a container that no longer exists.
 */
export const worthTelling = (tasks: Task[], exists: (id: string) => boolean, runs: Task[] = []) =>
  ownTasks(tasks, runs).filter((t) => !COPY.test(t.type) && !(STEP.test(t.type) && t.id && !exists(t.id)));

/**
 * Leaves out the tasks an installation started on the container it was making, such as copying
 * a log out of it. They are steps of the installation, which says itself how it ended, and
 * their container is gone when it failed. `runs` are installations that aren't among the tasks.
 */
export function ownTasks(tasks: Task[], runs: Task[] = []): Task[] {
  const all = [...tasks.filter((t) => t.type === 'csinstall'), ...runs];
  return tasks.filter((t) => isScript(t) || !all.some((run) => stepOf(t, run)));
}
// a stopped installation can still be ending its last step
const stepOf = (t: Task, run: Task) => run.node === t.node && run.id === t.id && t.starttime >= run.starttime && t.starttime <= (run.endtime ?? Infinity) + 10;

const found = new Map<string, Task[]>();
/**
 * The installations that failed "Create container" tasks belong to, where the list no longer has
 * them. A person can make a container too, so the task alone doesn't say whose it is.
 */
export async function missingRuns(tasks: Task[]): Promise<Task[]> {
  const lost = ownTasks(tasks).filter((t) => t.type === 'vzcreate' && t.endtime && !taskOk(t.status));
  await Promise.all(lost.filter((t) => !found.has(t.upid)).map(async (t) => {
    const l = await opt<Task[]>(`/nodes/${t.node}/tasks?source=all&typefilter=csinstall&vmid=${t.id}&since=${t.starttime - 86400}&until=${t.starttime}`, 5000);
    if (l) found.set(t.upid, l.map((run) => ({ ...run, node: t.node })).filter((run) => stepOf(t, run)));
  }));
  return lost.flatMap((t) => found.get(t.upid) ?? []);
}
