import { describe, expect, it, vi } from 'vitest';
import * as api from './api';
import { missingRuns, ownTasks, worthTelling } from './scripttasks';
import type { Task } from './logview.svelte';

const task = (type: string, id: string, starttime: number, endtime?: number, node = 'pve1'): Task =>
  ({ upid: `${node}:${type}:${id}:${starttime}`, node, type, id, user: 'root@pam', starttime, endtime });
const left = (...tasks: Task[]) => ownTasks(tasks).map((t) => t.type);

describe('ownTasks', () => {
  const run = task('csinstall', '105', 1000, 1100);
  it('leaves out what an installation did to its own container', () => {
    expect(left(run, task('vzcreate', '105', 1005), task('pull_file', '105', 1090), task('vzdestroy', '105', 1099))).toEqual(['csinstall']);
    expect(left(run, task('pull_file', '105', 1103))).toEqual(['csinstall']);
  });
  it('and also while it is still going', () => expect(left(task('csinstall', '105', 1000), task('pull_file', '105', 5000))).toEqual(['csinstall']));
  it('keeps tasks from before and after it', () => expect(left(run, task('vzstart', '105', 900), task('vzstart', '105', 2000))).toEqual(['csinstall', 'vzstart', 'vzstart']));
  it('keeps tasks of other containers and nodes', () => expect(left(run, task('vzstart', '106', 1050), task('vzstart', '105', 1050, 1051, 'pve2'))).toEqual(['csinstall', 'vzstart', 'vzstart']));
  it('keeps what happens to a container during an update', () => expect(left(task('csupdate', '105', 1000, 1100), task('vzdump', '105', 1050))).toEqual(['csupdate', 'vzdump']));
});

describe('worthTelling', () => {
  const told = (...tasks: Task[]) => worthTelling(tasks, (id) => id === '101').map((t) => `${t.type} ${t.id}`);
  it("leaves out an installation's steps when the installation is off the list", () => expect(told(task('pull_file', '105', 1090), task('vzdestroy', '105', 1099))).toEqual([]));
  it('also when the ID is in use again', () => expect(told(task('pull_file', '101', 1090))).toEqual([]));
  it('keeps the rest', () => expect(told(task('vzstart', '101', 1), task('vzcreate', '105', 2), task('vzdump', '105', 3), task('srvreload', 'networking', 4))).toEqual(['vzstart 101', 'vzcreate 105', 'vzdump 105', 'srvreload networking']));
});

describe('missingRuns', () => {
  const made = (id: string, status: string) => ({ ...task('vzcreate', id, 1005, 1010), status });
  it('finds the installation of a failed container that is off the list, and asks once', async () => {
    const opt = vi.spyOn(api, 'opt').mockResolvedValue([task('csinstall', '105', 1000, 1012), task('csinstall', '105', 500, 600)]);
    const tasks = [made('105', 'broken pipe'), made('106', 'OK')];
    const runs = await missingRuns(tasks);
    expect(runs.map((r) => r.starttime)).toEqual([1000]);
    expect(worthTelling(tasks, () => false, runs).map((t) => t.id)).toEqual(['106']);
    await missingRuns(tasks);
    expect(opt).toHaveBeenCalledTimes(1);
    expect(opt.mock.calls[0][0]).toContain('/nodes/pve1/tasks?source=all&typefilter=csinstall&vmid=105&');
  });
  it('keeps a container that a person made', async () => {
    vi.spyOn(api, 'opt').mockResolvedValue([]);
    const tasks = [made('107', 'no space left')];
    expect(worthTelling(tasks, () => false, await missingRuns(tasks))).toHaveLength(1);
  });
});
