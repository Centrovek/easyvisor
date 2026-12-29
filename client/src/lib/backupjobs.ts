// What a backup job covers, and how to run one now. No API calls here, so it
// can be tested. A job covers every guest (all, minus exclude), a pool, or a
// list of guests; with `node` it only runs on that node.
import type { Res } from './cluster.svelte';
import { clean } from './form.svelte';

type Job = Record<string, any>;
const ids = (x: unknown) => String(x ?? '').split(',').map((s) => s.trim()).filter(Boolean);
export const what = (j: Job): 'all' | 'pool' | 'some' => (Number(j.all) ? 'all' : j.pool ? 'pool' : 'some');

/** Whether a job backs up this guest, whether or not the job is turned on. */
export function covers(j: Job, g: Pick<Res, 'vmid' | 'node' | 'pool'>): boolean {
  if (j.node && j.node !== g.node) return false;
  const w = what(j);
  if (w === 'all') return !ids(j.exclude).includes(String(g.vmid));
  return w === 'pool' ? g.pool === j.pool : ids(j.vmid).includes(String(g.vmid));
}
/** The first job that is on and covers the guest. */
export const jobFor = (jobs: Job[], g: Pick<Res, 'vmid' | 'node' | 'pool'>) => jobs.find((j) => String(j.enabled ?? 1) !== '0' && covers(j, g));

/** Settings of a job that a backup run takes too. When and whether the job runs, and its note, are the job's own. */
const RUN = ['bwlimit', 'compress', 'dumpdir', 'exclude-path', 'fleecing', 'ionice', 'lockwait', 'mailnotification', 'mailto', 'mode', 'notes-template', 'notification-mode',
  'pbs-change-detection-mode', 'performance', 'pigz', 'protected', 'prune-backups', 'remove', 'script', 'stdexcludes', 'stopwait', 'storage', 'tmpdir', 'zstd'];
/** The API returns some settings as objects; it takes them as "a=1,b=2". */
const flat = (x: any): string | number => (x && typeof x === 'object' ? (Array.isArray(x) ? x.join(',') : Object.entries(x).map(([k, v]) => `${k}=${v}`).join(',')) : typeof x === 'boolean' ? Number(x) : x);

/** The parameters for running a job now for these guests, with the job's own settings. */
export const runParams = (j: Job, vmids: (number | string)[]) =>
  clean({ mode: 'snapshot', ...Object.fromEntries(RUN.filter((k) => j[k] !== undefined).map((k) => [k, flat(j[k])])), vmid: vmids.join(',') });
