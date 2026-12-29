// How each guest fared in the backup runs of the task list. A run of several
// guests names none of them in its task, so what it did is read from its log.
import { taskOk } from './api';
import { readLines } from './logview.svelte';

type Run = { upid: string; node: string; type: string; id?: string; starttime: number; endtime?: number; status?: string };
export type Outcome = { ok: boolean; task: Run };

/** Which guests a run's log says were backed up (true) or not (false). */
export function readRun(lines: string[], runOk: boolean): Map<string, boolean> {
  const out = new Map<string, boolean>(), elsewhere = new Set<string>();
  let asked: string[] = [], through = runOk;
  for (const l of lines) {
    let m;
    if ((m = /^INFO: starting new backup job: vzdump((?: \d+)*)/.exec(l))) asked = m[1].split(' ').filter(Boolean);
    else if ((m = /^INFO: skip external VMs: (.*)/.exec(l))) for (const id of m[1].match(/\d+/g) ?? []) elsewhere.add(id);
    else if (/^INFO: Backup job finished/.test(l)) through = true;
    else if ((m = /^INFO: Starting Backup of VM (\d+)/.exec(l))) out.set(m[1], false);
    else if ((m = /^INFO: Finished Backup of VM (\d+)/.exec(l))) out.set(m[1], true);
    else if ((m = /^ERROR: Backup of VM (\d+) failed/.exec(l))) out.set(m[1], false);
  }
  // A run that broke off never got to some of the guests it was asked for. One that got
  // through its list names all it tried; the others are on another node.
  if (!through) for (const id of asked) if (!out.has(id) && !elsewhere.has(id)) out.set(id, false);
  return out;
}

const known = new Map<string, Map<string, boolean>>(); // a finished run's log doesn't change
/** Every finished run's outcome per guest, oldest run first. */
export async function backupOutcomes(tasks: Run[], read = (path: string) => readLines(path, 0)): Promise<[vmid: string, Outcome][]> {
  const runs = tasks.filter((t) => t.type === 'vzdump' && t.endtime).sort((a, b) => a.starttime - b.starttime);
  for (const k of known.keys()) if (!runs.some((t) => t.upid === k)) known.delete(k);
  return (await Promise.all(runs.map(async (task): Promise<[string, Outcome][]> => {
    const ok = taskOk(task.status);
    if (task.id) return [[task.id, { ok, task }]];
    let r = known.get(task.upid);
    if (!r) {
      const lines = await read(`/nodes/${task.node}/tasks/${encodeURIComponent(task.upid)}/log`).catch(() => []);
      r = readRun(lines, ok);
      if (lines.length) known.set(task.upid, r);
    }
    return [...r].map(([id, done]) => [id, { ok: done, task }]);
  }))).flat();
}
