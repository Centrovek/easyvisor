// What the dashboards and people's own pages show about the whole cluster:
// nodes, guests, storage, tasks, Ceph, HA and what needs attention. Each page
// makes its own and keeps it going while it is open.
import { denied, need, unread } from './rights.svelte';
import { backupOutcomes } from './backupruns';
import { kept, opt, PATIENCE, taskOk } from './api';
import { isScript, missingRuns, worthTelling } from './scripttasks';
import { live } from './guest.svelte';
import { tagged } from './naming';
import { isOff, type Res } from './cluster.svelte';
import { openTaskLog } from './logview.svelte';
import { go } from '../app/router.svelte';
import { FULL, VERY_FULL, fullest } from './storageview';
import { ago, CONSOLES, pct, ROUTINE, size, taskName } from './format';
import type { Cell } from '../app/tiles';

export type Task = { upid: string; node: string; type: string; id?: string; user: string; starttime: number; endtime?: number; status?: string };
export type Item = { sev: '' | 'w' | 'b'; title: Cell; detail: string; /** the node it is on */ where: string; k: 'all' | 'node' | 'qemu' | 'lxc'; /** the guest it is about */ vmid?: string; run?: () => void };

/** What Proxmox didn't answer for just now, and what isn't known because of it. */
export const LOST = "couldn't be read";
/** Proxmox refused it because the user who tried lacks a right, so nothing is broken. */
const refused = (t: Task) => /Permission check failed/.test(t.status ?? '');
const failedLately = (t: Task, now: number) => !!t.endtime && now - t.endtime < 86400 && !taskOk(t.status) && !refused(t) && !CONSOLES.has(t.type);

export class Overview {
  loaded = $state(false);
  clusterName = $state('');
  version = $state('');
  quorate = $state(true);
  nodeCount = $state(0);
  /** Whether the cluster's own state could be read: it takes a right not everyone has. */
  statusOk = $state(true);
  nodes = $state.raw<Res[]>([]);
  guests = $state.raw<Res[]>([]);
  templates = $state.raw<Res[]>([]);
  storage = $state.raw<Res[]>([]);
  tasks = $state.raw<Task[]>([]);
  /** Installations by community scripts that are too old for the list above. */
  runs = $state.raw<Task[]>([]);
  ceph = $state.raw<any>(null);
  haSids = $state.raw<string[]>([]);
  haBad = $state.raw<string[]>([]);
  /** When each guest's last good backup in the task list ended. */
  backups = $state.raw(new Map<string, number>());

  /** Whether a guest is there, as far as this user can see. */
  #exists = (id: string) => !!need('VM.Audit', '/vms') || [...this.guests, ...this.templates].some((x) => String(x.vmid) === id);
  stores = $derived(fullest(this.storage, this.nodes));
  /** Guests with a good backup in the last 24 hours. */
  backedUp = $derived(new Set([...this.backups].filter(([, t]) => Date.now() / 1000 - t < 86400).map(([id]) => id)));
  failed24 = $derived(worthTelling(this.tasks, this.#exists, this.runs).filter((t) => failedLately(t, Date.now() / 1000)).length);
  /** What this user's rights hide from the checks of `attention`. */
  unchecked = $derived([denied('/cluster/status') && 'the cluster', denied('/cluster/ceph/status') && 'Ceph', denied('/cluster/ha/status/current') && 'HA',
    need('VM.Audit', '/vms') && 'other guests', need('Datastore.Audit', '/storage') && 'other storage', need('Sys.Audit', '/nodes') && "other users' tasks"].filter((x): x is string => !!x));
  missed = $derived([!this.statusOk && unread('/cluster/status') && 'the cluster', !this.ceph && unread('/cluster/ceph/status') && 'Ceph', !this.haSids.length && unread('/cluster/ha/status/current') && 'HA', !this.tasks.length && unread('/cluster/tasks') && 'the tasks'].filter((x): x is string => !!x));

  #asking = false;
  #got = { fast: false, rest: false };
  #show() { if (this.#got.fast && this.#got.rest) this.loaded = true; }

  /** What changes all the time: usage, what is running, and tasks. Proxmox has both at hand, so asking often costs little. */
  #fast = async () => {
    if (this.#asking) return;
    this.#asking = true;
    const [res, tl] = await Promise.all([opt<Res[]>('/cluster/resources'), kept<Task[]>('/cluster/tasks')]);
    const old = tl ? await missingRuns(tl) : [];
    this.#asking = false;
    if (!res) return;
    this.nodes = res.filter((r) => r.type === 'node').sort((a, b) => String(a.node).localeCompare(String(b.node)));
    this.guests = res.filter((r) => (r.type === 'qemu' || r.type === 'lxc') && !r.template);
    this.templates = res.filter((r) => (r.type === 'qemu' || r.type === 'lxc') && r.template);
    this.storage = res.filter((r) => r.type === 'storage');
    this.runs = old;
    this.tasks = tl ?? [];
    this.#got.fast = true;
    this.#show();
  };
  #slow = async () => {
    const [status, cephS, ha, ver] = await Promise.all([
      kept<any[]>('/cluster/status'),
      kept<any>('/cluster/ceph/status', PATIENCE),
      kept<any[]>('/cluster/ha/status/current'),
      kept<{ version: string }>('/version'),
    ]);
    this.statusOk = !!status;
    const cl = status?.find((x) => x.type === 'cluster');
    this.clusterName = cl?.name ?? '';
    this.quorate = cl ? !!cl.quorate : true;
    this.nodeCount = status?.filter((x) => x.type === 'node').length ?? 0;
    this.version = ver?.version ?? '';
    this.ceph = cephS;
    const services = (ha ?? []).filter((x) => x.type === 'service');
    this.haSids = services.map((x) => String(x.sid));
    this.haBad = services.filter((x) => /error|fence|recovery/.test(String(x.state ?? x.status))).map((x) => String(x.sid));
    this.#got.rest = true;
    this.#show();
  };
  #backups = async () => {
    const tasks = await opt<Task[]>('/cluster/tasks');
    if (tasks) this.backups = new Map((await backupOutcomes(tasks)).filter(([, o]) => o.ok).map(([id, o]) => [id, o.task.endtime!]));
  };
  /** Keep it up to date. Returns how to stop. */
  start() { const l = [live(this.#fast, 5000), live(this.#slow)]; return () => l.forEach((f) => f()); }
  /** The same for backups, which take reading logs. */
  startBackups() { return live(this.#backups); }

  /** Which kind of object a task is about: a VM, a container, or the node itself. */
  taskKind(t: Task): Item['k'] {
    const g = t.id ? [...this.guests, ...this.templates].find((x) => String(x.vmid) === t.id) : undefined;
    if (g) return g.type as 'qemu' | 'lxc';
    if (/^qm/.test(t.type)) return 'qemu';
    if (/^vz/.test(t.type) && t.type !== 'vzdump') return 'lxc';
    return 'node';
  }
  #named = (vmid?: string) => this.guests.find((x) => String(x.vmid) === vmid)?.name ?? vmid;

  /** Problems, most urgent first. With `only`, of the failed tasks just the ones it picks. */
  attention(only: (t: Task) => boolean = () => true): Item[] {
    const { nodes, guests, ceph } = this, named = this.#named;
    const out: Item[] = [];
    const now = Date.now() / 1000;
    if (!this.quorate) out.push({ sev: 'b', title: 'The cluster has lost quorum', detail: 'Changes are blocked until enough nodes are back online', where: 'Cluster', k: 'all' });
    for (const n of nodes) if (!isOff(n) && n.status !== 'online') out.push({ sev: 'w', title: "Node doesn't report its state", detail: 'It may still be running. Often a storage that hangs is the cause', where: n.node!, k: 'all', run: () => go(`node/${n.node}`) });
    for (const n of nodes) if (isOff(n)) out.push({ sev: 'b', title: 'Node is offline', detail: 'Its guests and storage are unavailable', where: n.node!, k: 'all' });
    if (ceph && ceph.health?.status && ceph.health.status !== 'HEALTH_OK') {
      const checks = Object.values<any>(ceph.health.checks ?? {}).map((c) => c.summary?.message).filter(Boolean);
      out.push({ sev: ceph.health.status === 'HEALTH_ERR' ? 'b' : 'w', title: `Ceph is ${ceph.health.status === 'HEALTH_ERR' ? 'in error' : 'warning'}`, detail: tagged(checks.slice(0, 2).join(' · ')) || ceph.health.status, where: 'Cluster', k: 'all' });
    }
    for (const sid of this.haBad) { const vmid = sid.replace(/^\D+/, ''); out.push({ sev: 'b', title: `HA can't keep ${named(vmid) ?? sid} running`, detail: 'Check the HA page', where: guests.find((g) => String(g.vmid) === vmid)?.node ?? 'Cluster', k: sid.startsWith('ct:') ? 'lxc' : 'qemu', vmid }); }
    // Not the community scripts: a failed installation removes its container, and Recent tasks has them all.
    const failed = worthTelling(this.tasks, this.#exists, this.runs).filter((t) => failedLately(t, now) && !isScript(t));
    for (const t of failed.filter(only).slice(0, 20)) out.push({ sev: ROUTINE.has(t.type) ? 'w' : 'b', title: [taskName(t.type), this.guests.some((x) => String(x.vmid) === t.id) ? { obj: { vmid: t.id } } : t.id, 'failed'], where: t.node, run: () => openTaskLog(t), detail: `${ago(t.endtime!)} · ${t.status}`, k: this.taskKind(t), vmid: t.id });
    for (const g of guests) if (g.maxdisk && g.disk && g.type === 'lxc' && g.disk / g.maxdisk >= 0.9) out.push({ sev: 'w', title: `Root disk of ${named(String(g.vmid))} is ${pct(g.disk, g.maxdisk)}% full`, detail: `${size(g.disk)} of ${size(g.maxdisk)}`, where: g.node!, k: 'lxc', vmid: String(g.vmid) });
    for (const s of this.stores) {
      const p = pct(s.used, s.total), where = s.node ?? 'Shared storage', run = () => go(`storage/${s.storage}`);
      if (s.lost.length) out.push({ sev: s.up ? 'w' : 'b', title: `${s.storage} can't be reached`, detail: s.node ? '' : `from ${s.lost.join(', ')}`, where, k: 'node', run });
      if (s.up && p >= FULL) out.push({ sev: p >= VERY_FULL ? 'b' : 'w', title: `${s.storage} is ${p}% full`, detail: `${size(s.used)} of ${size(s.total)}`, where, k: 'node', run });
    }
    return out.sort((a, b) => (a.sev === 'b' ? 0 : a.sev === 'w' ? 1 : 2) - (b.sev === 'b' ? 0 : b.sev === 'w' ? 1 : 2));
  }
}
