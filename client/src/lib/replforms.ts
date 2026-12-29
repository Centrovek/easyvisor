// Replication jobs: add, edit, run now and read the log.
import { kept, opt, write } from './api';
import { cluster, nodes, allGuests, refresh } from './cluster.svelte';
import { changes } from './guestoptions';
import { openForm, clean, type Field, type Opt } from './form.svelte';
import { act } from './editors';
import { on } from './optionforms';
import { openLog } from './logview.svelte';

const EVERY: Opt[] = [['*/15', '15 minutes'], ['*/5', '5 minutes'], ['*/30', '30 minutes'], ['hourly', 'hour'], ['*/2:00', '2 hours'], ['*/6:00', '6 hours'], ['daily', 'day, at midnight']];
export const everyText = (s?: string) => { const x = s ?? '*/15', t = EVERY.find(([k]) => k === x)?.[1]; return t ? `every ${t}` : x; };

const common = (j?: any): Field[] => {
  const s = j?.schedule ?? '*/15', known = EVERY.some(([x]) => x === s);
  return [
    { k: 'schedule', label: 'Every', type: 'select', def: known ? s : 'own', options: [...EVERY, ['own', 'own schedule…']] },
    { k: 'own', label: 'Schedule', req: true, show: (v) => v.schedule === 'own', def: known ? '' : s, placeholder: 'mon..fri 22:00', help: 'Like the backup schedules in Proxmox' },
    { k: 'rate', label: 'Speed limit', unit: 'MB/s', placeholder: 'none', def: j?.rate ? String(j.rate) : '', check: (x) => (/^\d+(\.\d+)?$/.test(x) && +x >= 1 ? undefined : 'A number from 1.') },
    { k: 'comment', label: 'Note', wide: true, def: j?.comment ?? '' },
    { k: 'on', label: 'On', type: 'check', def: on(!+(j?.disable ?? 0)) },
  ];
};
/** Job numbers are "guest-0", "guest-1" and so on; one may be free in between. */
export function freeJob(guest: string, ids: string[]) { let n = 0; while (ids.includes(`${guest}-${n}`)) n++; return `${guest}-${n}`; }

export const addReplication = (vmid?: number | string) => openForm({
  title: 'Add replication',
  intro: "Copies a guest's local ZFS disks to another node on a schedule.",
  fields: [
    { k: 'guest', label: 'Guest', type: 'select', def: vmid ? String(vmid) : undefined, options: () => allGuests().map((g): Opt => [String(g.vmid), `${g.name} (${g.vmid})`]) },
    { k: 'target', label: 'Copy to', type: 'select', options: (v) => nodes().filter((n) => n.status === 'online' && n.node !== allGuests().find((g) => String(g.vmid) === v.guest)?.node).map((n): Opt => [n.node!, n.node!]) },
    ...common(),
  ],
  submit: async (v) => {
    const ids = ((await opt<any[]>('/cluster/replication')) ?? []).map((j) => j.id);
    await write('POST', '/cluster/replication', clean({ id: freeJob(v.guest, ids), type: 'local', target: v.target, schedule: v.schedule === 'own' ? v.own : v.schedule, rate: v.rate, comment: v.comment, disable: v.on ? '' : 1 }));
  },
});
export const editReplication = (j: any, name: string) => openForm({
  title: `Edit replication of ${name} to ${j.target}`, ok: 'Save', fields: common(j),
  submit: async (v) => {
    const p = changes(j, { schedule: v.schedule === 'own' ? v.own : v.schedule, rate: v.rate, comment: v.comment, disable: v.on ? '0' : '1' }, { schedule: '*/15', disable: '0' });
    if (Object.keys(p).length) await write('PUT', `/cluster/replication/${encodeURIComponent(j.id)}`, p);
  },
});
export const toggleRepl = (j: any) => act('', () => write('PUT', `/cluster/replication/${encodeURIComponent(j.id)}`, { disable: +(j.disable ?? 0) ? 0 : 1 }), false);

/** The job runs on the node its guest is on. */
export const runRepl = (node: string, j: any) => act('Start the replication', () => write('POST', `/nodes/${node}/replication/${encodeURIComponent(j.id)}/schedule_now`), false);
export const replLog = (node: string, j: any, name: string) => openLog(`Replication of ${name} to ${j.target}`, `/nodes/${node}/replication/${encodeURIComponent(j.id)}/log`, `replication-${j.id}.log`, 'The last run');

/** Each job with its last result, which only the guest's node knows. */
export async function replJobs(guest?: string): Promise<any[]> {
  const jobs = ((await kept<any[]>('/cluster/replication')) ?? []).filter((j) => !guest || String(j.guest) === guest);
  if (!cluster.loaded) await refresh(); // the page was opened directly, and which node a guest is on isn't known yet
  const at = (j: any) => allGuests().find((g) => String(g.vmid) === String(j.guest))?.node;
  const ns = [...new Set(jobs.map(at).filter((n): n is string => !!n))];
  const st = Object.fromEntries(await Promise.all(ns.map(async (n) => [n, (await kept<any[]>(`/nodes/${n}/replication`)) ?? []])));
  return jobs.map((j) => ({ ...st[at(j) ?? '']?.find((s: any) => s.id === j.id), ...j, node: at(j) }));
}
