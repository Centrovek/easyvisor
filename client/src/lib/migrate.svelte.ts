// Moving VMs and containers to another node, one or several at a time.
//   VM, running         live migration; it keeps running
//   VM, stopped         offline migration
//   container, running  restart migration (Proxmox can't move one live)
//   container, stopped  offline migration
// Local disks are copied; `check` says beforehand what Proxmox would refuse.
// Each guest gets its own Proxmox task, started from here a few at a time.
import { opt, write, waitTask, taskOk, currentTicket, ticketUser } from './api';
import { cluster, refresh, type Res } from './cluster.svelte';
import { ask, type Fact } from './confirm.svelte';
import { size } from './format';
import { need } from './rights.svelte';

/** What Proxmox says about moving a guest (GET …/migrate). VMs spell some names with _, containers with -. */
export type Pre = {
  running?: number | boolean;
  local_disks?: { volid?: string; size?: number; cdrom?: number | boolean; is_vmstate?: number | boolean; referenced_in_snapshot?: Record<string, unknown> }[];
  local_resources?: string[];
  'mapped-resources'?: string[];
  'mapped-resource-info'?: Record<string, { name?: string; 'live-migration'?: number | boolean }>;
  not_allowed_nodes?: Record<string, NotAllowed>;
  'not-allowed-nodes'?: Record<string, NotAllowed>;
  'dependent-ha-resources'?: string[];
  'comigrated-ha-resources'?: string[];
  'has-dbus-vmstate'?: number | boolean;
};
type NotAllowed = { unavailable_storages?: string[]; 'unavailable-resources'?: string[]; 'blocking-ha-resources'?: { sid: string; cause?: string }[] };

export type Store = { storage: string; shared?: number; content?: string; active?: number; avail?: number; type?: string };
/** A guest as read from the API before moving it. */
export type Info = { g: Res; ha: boolean; pre: Pre | null; cfg: Record<string, unknown> | null; src: Store[]; /** a container's snapshots, by name */ snaps?: string[]; /** storage of its volumes the user may not see */ hidden?: string[]; /** why the user may not move it */ no?: string };
/** The target node: its storages, and whether it can take over a running VM's connection tracking. */
export type Target = { node: string; stores: Store[]; conntrack: boolean };
export type Opts = { storage: string; force: boolean; conntrack: boolean; root: boolean };

export type Plan = {
  how: 'live' | 'restart' | 'offline';
  notes: Fact[];
  /** Proxmox would refuse this move. */
  blocked: boolean;
  /** It is on the target already, so there is nothing to do. */
  already: boolean;
  /** Its only obstacle is a local device, which root may override. */
  forceable: boolean;
  /** It has disks to copy, so the target storage choice applies. */
  copies: boolean;
  params: Record<string, string | number>;
};

export const isCt = (g: Res) => g.type === 'lxc';
export const isCritical = (g: Res) => String(g.tags ?? '').split(/[;,\s]+/).includes('critical');
export const sid = (g: Res) => (isCt(g) ? 'ct:' : 'vm:') + g.vmid;
export const HOW = { live: 'live, keeps running', restart: 'restarts on the way', offline: 'while stopped' };
const list = (l: string[]) => [...new Set(l)].join(', ');

/** Storage types whose volumes Proxmox never copies together with snapshots. */
const NO_SNAPSHOTS = ['lvmthin', 'lvm'];

/** Work out how one guest would move, and what stands in the way. Pure, so it can be tested. */
export function check(i: Info, t: Target, o: Opts): Plan {
  const { g, pre, ha } = i;
  // the cluster list can be some seconds behind, so go by what the node says where it does
  const running = !isCt(g) && pre?.running != null ? !!+pre.running : g.status === 'running';
  const how = !running ? 'offline' : isCt(g) ? 'restart' : 'live';
  if (g.node === t.node) return { how, notes: [], blocked: true, already: true, forceable: false, copies: false, params: {} };
  const notes: Fact[] = [];
  let blocked = false, others = false; // others: something besides its devices blocks it
  const block = (text: string, devices = false) => { blocked = true; if (!devices) others = true; notes.push({ k: 'b', t: text }); };
  const params: Plan['params'] = { target: t.node };
  const no = (pre?.not_allowed_nodes ?? pre?.['not-allowed-nodes'])?.[t.node];

  let local: string[] = []; // storages whose volumes have to be copied
  let missing: string[] = []; // storages the target doesn't have
  let forceable = false;
  const type = (vol: string) => i.src.find((x) => x.storage === vol.split(':')[0])?.type ?? '';
  const snapshots = (names: string[], vols: string[]) => `Proxmox can’t copy its snapshots (${list(names)}) from ${list(vols.map((v) => v.split(':')[0]))}`;

  if (i.no) return { how, notes: [{ k: 'b', t: i.no }], blocked: true, already: false, forceable: false, copies: false, params: {} };
  if (g.lock) block(`Locked (${g.lock}); another task is using it`);

  if (isCt(g)) {
    if (!i.cfg) block("Couldn't read its settings");
    const vols = Object.entries(i.cfg ?? {}).filter(([k]) => /^(rootfs|mp\d+|unused\d+)$/.test(k)).map(([k, v]) => ({ k, vol: String(v).split(',')[0].replace(/^volume=/, ''), shared: /(^|,)shared=1(,|$)/.test(String(v)) }));
    const bind = vols.filter((v) => v.vol.startsWith('/') && !v.shared);
    if (bind.length) block(`Uses a folder or device of ${g.node} directly (${list(bind.map((v) => v.vol))})`);
    const all = vols.filter((v) => !v.vol.startsWith('/')).map((v) => v.vol.split(':')[0]);
    const hidden = all.filter((s) => i.hidden?.includes(s));
    if (hidden.length) notes.push({ k: 'w', t: `Can’t check its storage (${list(hidden)}) with your rights` });
    const stores = all.filter((s) => !hidden.includes(s));
    local = stores.filter((s) => !i.src.find((x) => x.storage === s)?.shared);
    missing = stores.filter((s) => !t.stores.some((x) => x.storage === s));
    // every snapshot of a container includes its root disk
    const root = vols.find((v) => v.k === 'rootfs')?.vol ?? '';
    if (i.snaps?.length && local.includes(root.split(':')[0]) && NO_SNAPSHOTS.concat('dir').includes(type(root))) block(`${snapshots(i.snaps, [root])}; delete them first`);
    if (running) {
      params.restart = 1;
      notes.push({ k: 'w', t: 'Shuts down, moves, then starts again; Proxmox can’t move a running container' });
    }
  } else {
    if (!pre) block("Couldn't check whether it can move");
    if (running) params.online = 1;
    const disks = pre?.local_disks ?? [];
    const cloudinit = (v: string) => v.includes(`vm-${g.vmid}-cloudinit`);
    const cd = disks.filter((d) => +(d.cdrom ?? 0) && !cloudinit(d.volid ?? ''));
    if (cd.length) block(`A CD or ISO on ${g.node} is in its drive (${list(cd.map((d) => d.volid ?? ''))}); eject it first`);
    const copy = disks.filter((d) => !+(d.cdrom ?? 0));
    const raw = copy.filter((d) => (d.volid ?? '').startsWith('/'));
    if (raw.length) block(`Uses a disk of ${g.node} directly (${list(raw.map((d) => d.volid!))})`);
    if (copy.length) {
      params['with-local-disks'] = 1;
      const total = copy.reduce((a, d) => a + (d.size ?? 0), 0);
      notes.push({ t: `Copies its local disks${total ? ` (${size(total)})` : ''}, which can take a while` });
    }
    // what the source storage can send along with its snapshots, as Proxmox checks it when the move starts
    const snapped = copy.filter((d) => !+(d.is_vmstate ?? 0) && Object.keys(d.referenced_in_snapshot ?? {}).length);
    const names = (l: typeof copy) => l.flatMap((d) => Object.keys(d.referenced_in_snapshot!));
    const never = snapped.filter((d) => NO_SNAPSHOTS.includes(type(d.volid ?? '')));
    const live = running ? snapped.filter((d) => ['dir', 'btrfs'].includes(type(d.volid ?? ''))) : [];
    const zfs = running ? snapped.filter((d) => type(d.volid ?? '') === 'zfspool') : [];
    if (never.length) block(`${snapshots(names(never), never.map((d) => d.volid!))}; delete them first`);
    else if (live.length) block(`${snapshots(names(live), live.map((d) => d.volid!))} while it runs; shut it down or delete them first`);
    else if (zfs.length) notes.push({ k: 'w', t: `${snapshots(names(zfs), zfs.map((d) => d.volid!))} while it runs, unless those disks are replicated` });
    local = copy.map((d) => d.volid ?? '').filter((v) => v.includes(':')).map((v) => v.split(':')[0]);
    missing = no?.unavailable_storages ?? [];

    // devices: mapped ones can move if the target has them; others tie the VM to its node
    const info = pre?.['mapped-resource-info'];
    const mapped = info ? Object.keys(info) : pre?.['mapped-resources'] ?? [];
    if (no?.['unavailable-resources']?.length) block(`${t.node} has no match for its mapped devices (${list(no['unavailable-resources'])})`);
    if (running && mapped.length) {
      const stuck = mapped.filter((k) => !+(info?.[k]?.['live-migration'] ?? 0));
      if (stuck.length) block(`Shut it down first: its mapped devices can’t move live (${list(stuck)})`);
      else notes.push({ k: 'w', t: `Moves its mapped devices live (${list(mapped)}), which Proxmox calls experimental` });
    }
    const devices = (pre?.local_resources ?? []).filter((r) => !mapped.includes(r));
    if (devices.length) {
      const can = !running && o.root && !ha;
      forceable = can && !blocked;
      if (can && o.force) {
        params.force = 1;
        notes.push({ k: 'w', t: `Uses devices of ${g.node} (${list(devices)}); it won’t start on ${t.node} without the same ones` });
      } else block(`Uses devices of ${g.node} (${list(devices)})${running ? '' : ha ? '; take it out of HA to move it anyway' : o.root ? '' : '; only root@pam can move it anyway'}`, true);
    }
    if (running && !ha && o.conntrack && t.conntrack && pre?.['has-dbus-vmstate']) params['with-conntrack-state'] = 1;
  }

  // HA moves guests itself and doesn't take a target storage along
  const move = [...new Set([...local, ...missing])];
  if (move.length && o.storage && !ha) params[isCt(g) ? 'target-storage' : 'targetstorage'] = move.map((s) => `${s}:${o.storage}`).join(',');
  else if (missing.length) block(`${t.node} doesn’t have its storage (${list(missing)})${ha ? ', and HA can’t change storage on the way' : '; pick a target storage'}`);
  else if (ha && o.storage && local.length) notes.push({ k: 'w', t: 'HA keeps the storage names, so the target storage isn’t used' });
  if (isCt(g) && local.length) notes.push({ t: 'Copies its volumes, which can take a while' });

  for (const b of no?.['blocking-ha-resources'] ?? []) block(b.cause === 'node-affinity' ? `An HA rule doesn’t allow it on ${t.node}` : `An HA rule keeps it apart from ${b.sid}`);
  const along = pre?.['dependent-ha-resources'] ?? pre?.['comigrated-ha-resources'] ?? [];
  if (along.length) notes.push({ k: 'w', t: `HA rules move ${list(along)} along with it` });

  return { how, notes, blocked, already: false, forceable: forceable && !others, copies: move.length > 0, params };
}

/** Storages on the target that can hold the disks of every kind of guest being moved. */
export const storesFor = (t: Target, gs: Res[]) => t.stores.filter((s) => s.active && gs.every((g) => String(s.content ?? '').split(',').includes(isCt(g) ? 'rootdir' : 'images')));

export async function loadTarget(node: string): Promise<Target> {
  const [stores, cap] = await Promise.all([opt<Store[]>(`/nodes/${node}/storage?enabled=1`), opt<any>(`/nodes/${node}/capabilities/qemu/migration`)]);
  return { node, stores: stores ?? [], conntrack: !!cap?.['has-dbus-vmstate'] };
}

export async function loadInfo(gs: Res[], target: string): Promise<Info[]> {
  const src = new Map([...new Set(gs.map((g) => g.node!))].map((n) => [n, opt<Store[]>(`/nodes/${n}/storage`)]));
  const ha = opt<any[]>('/cluster/ha/resources');
  return Promise.all(gs.map(async (g) => {
    if (g.node === target) return { g, ha: false, pre: null, cfg: null, src: [] }; // stays where it is
    const B = `/nodes/${g.node}/${g.type}/${g.vmid}`;
    const [pre, cfg, snaps] = await Promise.all([opt<Pre>(`${B}/migrate?target=${target}`), isCt(g) ? opt<any>(B + '/config') : null, isCt(g) ? opt<{ name: string }[]>(B + '/snapshot') : null]);
    const from = (await src.get(g.node!)) ?? [];
    const hidden = Object.entries(cfg ?? {}).filter(([k]) => /^(rootfs|mp\d+|unused\d+)$/.test(k)).map(([, v]) => String(v).split(',')[0].replace(/^volume=/, '')).filter((v) => !v.startsWith('/')).map((v) => v.split(':')[0])
      .filter((s) => !from.some((x) => x.storage === s) && need('Datastore.Audit|Datastore.AllocateSpace', `/storage/${s}`));
    return { g, pre, cfg, hidden, no: need('VM.Migrate', `/vms/${g.vmid}`), snaps: (snaps ?? []).map((s) => s.name).filter((n) => n !== 'current'), ha: (await ha)?.some((h) => h.sid === sid(g)) ?? !!g.hastate, src: from };
  }));
}

// ---- choosing guests from the whole cluster ----------------------------------------

export type Only = 'all' | 'run' | 'vm' | 'ct';
/** The guests that match, by node. Guests of a node that is offline can't move, so they are left out. */
export function pickGroups(gs: Res[], ns: Res[], only: Only, q: string): { node: string; guests: Res[] }[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (g: Res) => (only === 'all' || (only === 'run' ? g.status === 'running' : isCt(g) === (only === 'ct')))
    && words.every((w) => `${g.name} ${g.vmid} ${g.tags ?? ''} ${g.pool ?? ''} ${g.node}`.toLowerCase().includes(w));
  return ns.filter((n) => n.status === 'online').map((n) => ({ node: n.node!, guests: gs.filter((g) => g.node === n.node && fits(g)) })).filter((x) => x.guests.length);
}

// ---- running the moves -------------------------------------------------------------

export type Step = { g: Res; from: string; params: Plan['params']; ha: boolean; state: 'waiting' | 'moving' | 'done' | 'failed' | 'skipped'; msg?: string };
export type Job = { target: string; steps: Step[]; stop: boolean; finished: boolean };

/** `pick` is set when the guests are chosen in the dialog itself; it keeps the choice (resource ids) for going back. */
export const migration = $state<{ pick: { only: Only; ids: string[] } | null; open: Res[] | null; view: Job | null; jobs: Job[] }>({ pick: null, open: null, view: null, jobs: [] });

export const closeMigrate = () => { migration.pick = null; migration.open = null; migration.view = null; };
/** Open the dialog for these guests. */
export const openMigrate = (gs: Res[]) => { closeMigrate(); migration.open = gs.map((g) => ({ ...g })); };
/** Open the dialog to choose guests from any node first. */
export const pickMigrate = (only: Only = 'all') => { closeMigrate(); migration.pick = { only, ids: [] }; };
/** Show how a job goes, or went: a finished one leaves the list once it was looked at. */
export const showJob = (j: Job) => { closeMigrate(); migration.view = j; if (j.finished) drop(j); };
const drop = (j: Job) => { migration.jobs = migration.jobs.filter((x) => x !== j); };
/** Steps of a job that are over, whatever the outcome. */
export const stepsOver = (j: Job) => j.steps.filter((s) => s.state !== 'waiting' && s.state !== 'moving').length;
export const stepsDone = (j: Job) => j.steps.filter((s) => s.state === 'done').length;
export const isRoot = () => ticketUser(currentTicket() ?? '') === 'root@pam';

const DAY = 86400;
const nap = (s: number) => new Promise((r) => setTimeout(r, s * 1000));

/**
 * HA only takes the request; its manager does the move a little later. Wait
 * until the guest shows up on the target, and give up once HA has had time to
 * begin and isn't working on it.
 */
export async function waitHa(vmid: number, target: string, everyS = 5, graceS = 60): Promise<string> {
  let idle = 0;
  for (let s = 0; s < DAY; s += everyS) {
    await nap(everyS);
    await refresh();
    const r = cluster.resources.find((x) => (x.type === 'qemu' || x.type === 'lxc') && x.vmid === vmid);
    const busy = r?.hastate === 'migrate' || r?.hastate === 'relocate' || !!r?.lock;
    if (r?.node === target && !busy) return 'OK';
    if (r?.hastate === 'error') return 'HA reports an error; see its status under HA';
    idle = busy ? 0 : idle + everyS;
    if (idle >= graceS) return `HA took the request but the guest is still on ${r?.node ?? 'its node'}; see Tasks and the HA page`;
  }
  return 'timeout';
}

/** Why a move failed, from its task log; the task itself only ends with "migration aborted". */
export function whyNotMoved(lines: string[], status: string): string {
  const l = lines.map((x) => x.replace(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d /, '').trim());
  const disks = l.filter((x) => /^can't migrate local /.test(x));
  if (disks.length) return [...new Set(disks)].join('; ');
  const errs = l.filter((x) => x.startsWith('ERROR: ')).map((x) => x.slice(7).replace(/^migration aborted \(duration [\d:]+\): /, ''));
  return errs[0] || status;
}

async function runStep(s: Step, target: string) {
  // HA, or another guest that took it along, may have moved it while it waited its turn
  const now = cluster.resources.find((x) => x.id === s.g.id)?.node;
  if (now === target) { s.state = 'done'; return; }
  if (now && now !== s.from) { s.state = 'failed'; s.msg = `It moved to ${now} while it waited; migrate it again from there`; return; }
  s.state = 'moving';
  try {
    const upid = await write<string>('POST', `/nodes/${s.from}/${s.g.type}/${s.g.vmid}/migrate`, s.params);
    let st = await waitTask(s.from, upid, DAY, 2);
    if (taskOk(st) && s.ha) st = await waitHa(s.g.vmid!, target);
    s.state = taskOk(st) ? 'done' : 'failed';
    if (s.state === 'failed') s.msg = st === 'timeout' ? 'Still running after a day; see Tasks'
      : whyNotMoved(((await opt<{ t: string }[]>(`/nodes/${s.from}/tasks/${encodeURIComponent(upid)}/log?limit=5000`)) ?? []).map((l) => l.t), st);
  } catch (e) {
    s.state = 'failed';
    s.msg = (e as Error).message;
  }
  await refresh();
}

/** Move one guest without the dialog, for work that goes on by itself. Returns why it didn't, or ''. */
export async function moveOne(info: Info, target: string, plan: Plan): Promise<string> {
  const s: Step = { g: info.g, from: info.g.node!, params: plan.params, ha: info.ha, state: 'waiting' };
  await runStep(s, target);
  return s.state === 'done' ? '' : s.msg || 'It failed; see Tasks';
}

/** Move the guests, `atOnce` at a time. Goes on when the dialog is closed; failures are then shown at the end,
 *  and a job without any stays in the list until someone looks at how it went, or the next one starts. */
export async function start(target: string, moves: { info: Info; plan: Plan }[], atOnce: number): Promise<void> {
  migration.jobs = migration.jobs.filter((j) => !j.finished);
  migration.jobs.push({ target, stop: false, finished: false, steps: moves.map((m) => ({ g: m.info.g, from: m.info.g.node!, params: m.plan.params, ha: m.info.ha, state: 'waiting' })) });
  const job = migration.jobs[migration.jobs.length - 1]; // the reactive copy
  showJob(job);
  const worker = async () => {
    for (;;) {
      const s = job.steps.find((x) => x.state === 'waiting');
      if (!s) return;
      if (job.stop) s.state = 'skipped';
      else await runStep(s, target);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, atOnce), job.steps.length) }, worker));
  job.finished = true;
  const failed = job.steps.filter((s) => s.state === 'failed');
  if (failed.length || migration.view === job) drop(job);
  if (failed.length && migration.view !== job)
    await ask({ level: 'block', title: `${failed.length} of ${job.steps.length} didn't move to ${target}`, facts: failed.map((s) => ({ k: 'b' as const, t: `${s.g.name}: ${s.msg}` })) });
}
