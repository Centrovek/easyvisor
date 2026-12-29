// Copying guests: clone a VM or container (now, or from a snapshot), create
// one from a template, and turn a guest into a template.
//   full copy    its own disks; can go to other storage
//   linked copy  shares the template's disks; templates only, as in Proxmox's own interface
import { opt, write, waitTask, taskOk } from './api';
import { cluster, refresh, templates, type Res } from './cluster.svelte';
import { cloneParams, ctVolumes, failedClone, fixedIps, templateDialog, isCt } from './clonerules';
import { ask, guestFacts } from './confirm.svelte';
import { openForm, type Opt, type Vals } from './form.svelte';
import { idCheck, nextId } from './creators';
import { num } from './editors';
import { poolField } from './poolfield';
import { go, route } from '../app/router.svelte';

type Store = { storage: string; type?: string; shared?: number; active?: number; avail?: number };
const word = (g: Res) => (isCt(g) ? 'container' : 'VM');
const path = (g: Res) => `/nodes/${g.node}/${g.type}/${g.vmid}`;
const page = (g: Res, vmid: number | string = g.vmid!) => `${isCt(g) ? 'ct' : 'vm'}/${vmid}`;
const label = (g: Res) => g.name ?? String(g.vmid);

export async function makeTemplate(g: Res): Promise<void> {
  if (!(await ask(templateDialog(word(g), label(g), await guestFacts(g.type as 'qemu' | 'lxc', g.node!, g.vmid!))))) return;
  try {
    const upid = await write<string | null>('POST', path(g) + '/template'); // a task for VMs, done at once for containers
    const st = upid ? await waitTask(g.node!, upid, 3600) : 'OK';
    if (!taskOk(st)) await ask({ level: 'block', title: "That didn't finish", body: st });
    // The cluster list takes a while to say it is a template; show it as one meanwhile.
    for (let i = 0; taskOk(st) && i < 15; i++) {
      await refresh();
      const r = cluster.resources.find((x) => x.id === g.id);
      if (!r || r.template) return;
      r.template = 1;
      await new Promise((f) => setTimeout(f, 1000));
    }
  } catch (e) { await ask({ level: 'block', title: 'That failed', body: (e as Error).message }); }
  await refresh();
}

/** Follow a clone after its dialog closed. Big disks can take hours. */
async function follow(g: Res, name: string, vmid: string, upid: string) {
  const st = await waitTask(g.node!, upid, 86400);
  await refresh();
  if (taskOk(st)) return;
  if (st === 'timeout') {
    await ask({ level: 'block', title: `Copying to ${name} is still running`, body: 'See Tasks for how it goes.' });
    return;
  }
  // Proxmox usually removes the unfinished copy, but not when the task was cut off.
  const copy = cluster.resources.find((r) => r.type === g.type && String(r.vmid) === vmid);
  const [c, s] = await Promise.all([copy ? opt<any>(path(copy) + '/config') : null, opt<any>(path(g) + '/config')]);
  if (!copy && route.path === page(g, vmid)) go(page(g));
  await ask(failedClone(g, name, vmid, st, { copy: copy ? { lock: c?.lock ?? copy.lock } : null, sourceLock: s?.lock }));
}

type Src = { cfg: any; snaps: any[] };

/** The form for one guest, or for picking one of several templates. */
function cloneForm(sources: Res[], one: Src | null, o: { snap?: string; node?: string }) {
  const src = (v: Vals) => sources.find((g) => g.id === v.from) ?? sources[0];
  const tpl = !!sources[0].template;
  const fixed = sources.length === 1 && one ? sources[0] : null;
  const memo = new Map<string, Promise<any>>();
  const once = <T>(p: string): Promise<T | null> => { if (!memo.has(p)) memo.set(p, opt(p)); return memo.get(p)!; };
  const stores = async (node: string, content = '') => ((await once<Store[]>(`/nodes/${node}/storage?enabled=1${content && '&content=' + content}`)) ?? []);
  const files = new Set<string>(); // storages that can hold more than raw disks
  const able = new Map<string, boolean>(); // whether Proxmox can make this kind of copy
  const key = (v: Vals) => `${src(v).id} ${v.mode || (tpl ? 'clone' : 'copy')} ${v.snap ?? ''}`;

  /** Nodes the copy can go to: the guest's own, and others when its disks are on shared storage. */
  async function targets(v: Vals): Promise<Opt[]> {
    const g = src(v), mode = v.mode || (tpl ? 'clone' : 'copy'), k = key(v);
    const f = await once<{ hasFeature?: number | boolean; nodes?: string[] }>(`${path(g)}/feature?feature=${mode}${v.snap ? '&snapname=' + encodeURIComponent(v.snap) : ''}`);
    if (f) able.set(k, !!+(f.hasFeature ?? 1));
    const on = cluster.resources.filter((r) => r.type === 'node' && r.status === 'online').map((r) => r.node!).sort();
    let ok = f?.nodes ?? [];
    if (isCt(g)) {
      const [cfg, st] = await Promise.all([once<any>(path(g) + '/config'), stores(g.node!)]);
      const mine = ctVolumes(cfg).stores;
      if (mine.length && mine.every((s) => st.find((x) => x.storage === s)?.shared)) {
        const has = await Promise.all(on.map(async (n) => { const l = await stores(n); return mine.every((s) => l.some((x) => x.storage === s)); }));
        ok = on.filter((_, i) => has[i]);
      } else ok = [];
    }
    const own = (n: string) => Number(n === g.node);
    return on.filter((n) => own(n) || ok.includes(n)).sort((a, b) => own(b) - own(a)).map((n) => [n, n === g.node ? `${n} (where it is now)` : n]);
  }

  const ips = fixedIps(one?.cfg), binds = one && fixed && isCt(fixed) ? ctVolumes(one.cfg).binds : [];
  const warn = [binds.length && `Proxmox can't clone a container that uses a folder of its node (${binds.join(', ')}). Remove that mount first.`,
    ips.length && `The copy gets the same fixed address (${ips.join(', ')}). Change it under Network before you start the copy.`].filter(Boolean).join(' ');
  const live = !!fixed && isCt(fixed) && fixed.status === 'running'; // a running container can only be copied from a snapshot
  const snaps = [...(one?.snaps ?? [])].sort((a, b) => (b.snaptime ?? 0) - (a.snaptime ?? 0));
  const id = (x: Opt[]) => x[0]?.[0] ?? '';
  const kindOf = (g: Res) => (sources.some((x) => x.type !== g.type) ? ` · ${word(g)}` : '');

  openForm({
    title: tpl ? `Create ${fixed ? `a ${word(fixed)} from ${label(fixed)}` : 'from a template'}` : `Clone ${label(fixed!)}`,
    intro: tpl ? 'A new guest that starts as a copy of the template.' : `A copy with its own ID and network hardware address. ${label(fixed!)} itself doesn't change.`,
    warn: warn || undefined,
    ok: tpl ? 'Create' : 'Clone',
    fields: [
      { k: 'name', label: 'Name', req: true, check: (x) => (/^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$/.test(x) ? undefined : 'Letters, digits, - and . only.') },
      ...(fixed ? [] : [{ k: 'from', label: 'Template', type: 'select' as const, def: sources[0].id, options: sources.map((g): Opt => [g.id, `${label(g)} (${g.vmid})${kindOf(g)} · on ${g.node}`]) }]),
      ...(tpl ? [{ k: 'mode', label: 'Disks', type: 'select' as const, def: 'clone', help: 'Linked is quick and small, but needs the template', options: [['clone', 'Linked copy'], ['copy', 'Full copy']] as Opt[] }] : []),
      ...(snaps.length ? [{ k: 'snap', label: 'Copy from', type: 'select' as const, def: o.snap ?? (live ? snaps[0].name : ''), options: [...(live ? [] : [['', 'how it is now']]), ...snaps.map((s) => [s.name, `snapshot “${s.name}”`])] as Opt[] }] : []),
      { k: 'node', label: 'Create on', type: 'select', req: true, options: targets,
        def: async (v) => { const l = await targets(v); return l.some(([n]) => n === o.node) ? o.node! : id(l); },
        check: (_, v) => (able.get(key(v)) === false ? (v.mode === 'clone' ? "This template's storage can't make linked copies. Choose a full copy." : `Its storage can't copy ${v.snap ? 'from a snapshot' : 'these disks'}.`) : undefined) },
      { k: 'storage', label: 'Disk storage', type: 'select', def: '', show: (v) => v.mode !== 'clone', options: async (v) => {
        const l = (await stores(v.node || src(v).node!, isCt(src(v)) ? 'rootdir' : 'images')).filter((s) => s.active);
        for (const s of l) if (['dir', 'nfs', 'cifs', 'btrfs'].includes(s.type ?? '')) files.add(s.storage);
        return [['', 'same as now'], ...l.map((s): Opt => [s.storage, `${s.storage}${s.avail ? ` · ${Math.round(s.avail / 1e9)} GB free` : ''}`])];
      } },
      { k: 'vmid', label: 'Guest ID', def: nextId, req: true, check: idCheck, more: true },
      { k: 'format', label: 'Disk format', type: 'select', def: '', more: true, show: (v) => v.mode !== 'clone' && !isCt(src(v)) && files.has(v.storage), options: [['', 'same as now, if it can'], ['qcow2', 'qcow2 (allows snapshots)'], ['raw', 'raw'], ['vmdk', 'vmdk']] },
      { k: 'bwlimit', label: 'Speed limit', unit: 'MiB/s', placeholder: 'storage default', help: '0 for no limit', check: num(0), more: true, show: (v) => v.mode !== 'clone' },
      poolField(),
    ],
    submit: async (v) => {
      const g = src(v);
      const upid = await write<string>('POST', path(g) + '/clone', cloneParams(g, v));
      // Open the new guest as soon as the cluster lists it; the copying goes on behind it.
      for (let i = 0; i < 8; i++) {
        await refresh();
        if (cluster.resources.some((r) => String(r.vmid) === v.vmid)) break;
        await new Promise((r) => setTimeout(r, 700));
      }
      follow(g, v.name, v.vmid, upid);
      go(page(g, v.vmid));
    },
  });
}

/** Clone a guest, or create one from it if it is a template. */
export async function openClone(res: Res, snap?: string): Promise<void> {
  // Ask the node itself: the cluster list can be some seconds behind.
  const [cfg, cur, l] = await Promise.all([opt<any>(path(res) + '/config'), opt<any>(path(res) + '/status/current'), opt<any[]>(path(res) + '/snapshot')]);
  const g: Res = { ...res, status: cur?.status ?? res.status, template: +(cfg?.template ?? 0) || res.template };
  const snaps = g.template ? [] : (l ?? []).filter((s) => s.name !== 'current');
  if (isCt(g) && g.status === 'running' && !snaps.length) {
    await ask({ level: 'block', title: `${label(g)} is running`, body: 'A running container can only be cloned from a snapshot. Take one on its Snapshots page, or shut it down first.' });
    return;
  }
  cloneForm([g], { cfg, snaps }, { snap });
}

/** Create a guest from any template, of one kind or both. */
export function createFromTemplate(o: { type?: 'qemu' | 'lxc'; node?: string } = {}): void {
  const l = templates().filter((t) => !o.type || t.type === o.type);
  // templates on the node you're looking at first
  if (l.length) cloneForm([...l].sort((a, b) => Number(b.node === o.node) - Number(a.node === o.node)).map((t) => ({ ...t })), null, { node: o.node });
}
