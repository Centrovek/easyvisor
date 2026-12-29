// Works through a rebuild by itself: does one step after the other, notes each
// in the cluster, and stops with the reason when something isn't as expected
//. What comes next is decided in lib/rebuildplan.ts.
// It runs in the browser, so it goes on while Easyvisor is open, on any page;
// whoever opens the page later goes on where it was.
import { changed, get, opt, taskOk, waitTask, write } from './api';
import { AgentError, agentDo, agents, lookAgent, startAgent, type InstallAsk } from './agent.svelte';
import { AGENT_PATH, AGENT_VERSION } from './agentproto';
import { readCeph } from './ceph';
import { allGuests, cluster, refresh, type Res } from './cluster.svelte';
import { ask, type Fact } from './confirm.svelte';
import { readDisks } from './diskforms';
import { list, openForm, progressOf, type Opt } from './form.svelte';
import { size } from './format';
import { check, isRoot, loadInfo, loadTarget, moveOne, sid, storesFor, type Info } from './migrate.svelte';
import { plain } from './rights';
import { WEB_DIR, and, choices, gaveOsds, healthOf, mindKept, nextStep, others, pickDisks, spread, toMove, type Choice, type Extra, type Health, type MovedDisk, type Plan, type StepKey } from './rebuildplan';
import { BY_HAND, addressBad, downOsds, emptying, guestFate, inCluster, isOn, monStuck, noneToSpare, quorumAfter, removeBlock, savedGroups, stays, toBringBack, type Facts, type Run, type Saved } from './rebuildrules';
import { cephDo, dropServices, dropThem, haveDisks, inOut, keepDisks, lookUpdated, look, mark, need, reboot, skipOsds, through } from './rebuild.svelte';

type Row = Record<string, any>;
/** A person has to choose, which isn't a failure. */
class Asks extends Error { constructor(message: string, readonly ask: 'disk' | 'password' | 'update') { super(message); } }

/** What this page is doing right now. `say`: a line under the running step. */
export const runner = $state<{ node: string; busy: boolean; pause: boolean; say: string; share: number | null }>({ node: '', busy: false, pause: false, say: '', share: null });
const say = (t: string, share: number | null = null) => { runner.say = t; runner.share = share; };
const nap = (s: number) => new Promise((r) => setTimeout(r, s * 1000));

/** This browser, as the cluster knows it. */
export function me(): string {
  let id = localStorage.getItem('ev_rebuild_by');
  if (!id) { id = [...crypto.getRandomValues(new Uint8Array(10))].map((x) => (x % 36).toString(36)).join('') + 'x'; localStorage.setItem('ev_rebuild_by', id); }
  return id;
}
/** Another browser works through it, or did until it was closed. */
export const elsewhere = (p: Plan | undefined) => !!p?.on && !!p.by && p.by !== me();

/** Note in the cluster how far it is. Refused when another browser goes on with it, unless `take`. */
export async function keep(f: Facts, change: Partial<Plan>, take = false): Promise<Plan> {
  const via = await need(through(f.node, f.here));
  const now = (await agentDo<{ runs: Record<string, Run> }>(via, 'node_saved', {}, 30)).runs[f.node];
  if (!now) throw new AgentError(`Nothing is under way for ${f.node} any more.`);
  const was: Plan = { ...now.plan };
  delete was.by; delete was.at;
  const r = await agentDo<Run>(via, 'node_mark', { node: f.node, what: 'plan', by: me(), take: take ? 1 : 0, plan: { ...was, ...change } }, 20);
  if (f.run) f.run.plan = r.plan;
  return r.plan!;
}

/** Said yes to once, for a rebuild that was confirmed. */
const yes: InstallAsk = async () => true;
async function agentOn(node: string) { if (!(await startAgent(node, yes))) throw new AgentError(`Easyvisor's agent doesn't start on ${node}.`); }
/** Wait for a task and pass on how far it is. Throws what went wrong. */
async function done(node: string, upid: string, what = '', fine?: RegExp): Promise<void> {
  let stop = false, start = 0;
  const follow = async () => {
    while (!stop) {
      const l = ((await opt<{ t: string }[]>(`/nodes/${node}/tasks/${encodeURIComponent(upid)}/log?start=${start}&limit=5000`)) ?? []).filter((x) => x.t !== 'no content');
      const t = progressOf(l.map((x) => x.t));
      if (t && !stop) say(what ? `${what}: ${t}` : t, /%$/.test(t) ? parseFloat(t) / 100 : null);
      start += l.length;
      await nap(2);
    }
  };
  void follow();
  const st = await waitTask(node, upid, 24 * 3600, 2, 30).finally(() => { stop = true; });
  if (!taskOk(st) && !fine?.test(st)) throw new Error(st === 'timeout' ? 'It still runs after a day. See Tasks.' : st);
}
const online = async (n: string) => { const st = await opt<Row[]>('/cluster/status'); return st ? !!st.find((x) => x.type === 'node' && x.name === n)?.online : null; };
/** The facts as they are now. Throws when they can't be read. */
async function now(node: string): Promise<Facts> {
  const l = await look(node, 'rebuild');
  if (!l?.facts || !l.all) throw new Error(l?.bad || "Couldn't read how far it is.");
  return l.facts;
}

// ---- what each step does

/** Passwords are only ever here, and only until they are used. */
const secret: { join?: { address: string; key: string; password: string; net: number }; vote?: string } = {};

/** Guests with the memory they need and what stands in the way of each target. */
async function movable(f: Facts, gs: Res[], to: string[]): Promise<{ where: Record<number, string>; info: Map<number, Map<string, Info>>; why: Record<number, string>; store: Record<number, string> }> {
  const info = new Map<number, Map<string, Info>>(gs.map((g) => [g.vmid!, new Map()])), why: Record<number, string> = {}, not: Record<number, string[]> = {}, best = new Map<string, string>();
  for (const n of to) {
    const t = await loadTarget(n), l = await loadInfo(gs, n);
    for (const i of l) {
      const store = storesFor(t, [i.g]).sort((a, b) => (b.avail ?? 0) - (a.avail ?? 0))[0]?.storage ?? '', base = { force: false, conntrack: true, root: isRoot() };
      let p = check(i, t, { ...base, storage: '' }), s = '';
      if (p.blocked && store) { const q = check(i, t, { ...base, storage: store }); if (!q.blocked) { p = q; s = store; } }
      if (p.blocked) { (not[i.g.vmid!] ??= []).push(n); why[i.g.vmid!] = p.notes.find((x) => x.k === 'b')?.t ?? 'Proxmox refuses it'; }
      else { info.get(i.g.vmid!)!.set(n, i); best.set(`${i.g.vmid} ${n}`, s); }
    }
  }
  const free = to.map((node) => { const r = cluster.resources.find((x) => x.type === 'node' && x.node === node); return { node, free: (r?.maxmem ?? 0) - (r?.mem ?? 0) }; });
  const where = spread(gs.map((g) => ({ vmid: g.vmid!, mem: g.status === 'running' ? g.maxmem ?? 0 : 0, not: not[g.vmid!] })), free);
  return { where, info, why, store: Object.fromEntries(gs.map((g) => [g.vmid!, best.get(`${g.vmid} ${where[g.vmid!]}`) ?? ''])) };
}
async function moveAll(f: Facts, gs: Res[], to: string[]): Promise<Record<number, string>> {
  const bad: Record<number, string> = {}, m = await movable(f, gs, to);
  for (const [i, g] of gs.entries()) {
    const n = m.where[g.vmid!], x = n ? m.info.get(g.vmid!)?.get(n) : undefined, name = g.name ?? String(g.vmid);
    if (!n || !x) { bad[g.vmid!] = `${name}: ${m.why[g.vmid!] ?? 'no other node has enough free memory'}`; continue; }
    say(gs.length > 1 ? `${name} to ${n}, ${i + 1} of ${gs.length}` : `${name} to ${n}`, i / gs.length);
    const no = await moveOne(x, n, check(x, await loadTarget(n), { storage: m.store[g.vmid!] ?? '', force: false, conntrack: true, root: isRoot() }));
    if (no) bad[g.vmid!] = `${name}: ${no}`;
  }
  return bad;
}
const resOf = (f: Facts, only = toMove(f)): Res[] => allGuests().filter((g) => only.some((x) => x.vmid === g.vmid && x.type === g.type));

const DO: Record<StepKey, (f: Facts, p: Plan) => Promise<Partial<Plan> | void>> = {
  async save(f, p) {
    const n = f.node;
    await agentOn(n);
    say('Network, package sources, users, schedules and more');
    const s = await agentDo<Saved>(n, 'node_save', { extra: p.extra ?? f.saved?.extra ?? [] }, 180);
    const lost = s.left.filter((l) => !/isn't there$/.test(l));
    if (lost.length) throw new Error(`Not everything fits into the settings: ${lost.join('. ')}. Choose a storage for it, or leave it out, with "Add more to save".`);
    if (p.big?.length) await done(n, (await agentDo<{ upid: string }>(n, 'node_pack', { big: p.big }, 40)).upid);
  },
  async disks(f, p) { return { disks: await shiftDisks(f, p.disks ?? [], 'to') }; },
  async guests(f, p) {
    await refresh();
    const bad = await moveAll(f, resOf(f), others(f).filter((n) => f.members.find((m) => m.name === n)?.online)), ids = Object.keys(bad).map(Number);
    if (!ids.length) return;
    // one whose disks aren't erased may stay, and is off until the node is back
    const fate = guestFate(await now(f.node)), may = f.run?.clean ? [] : ids.filter((id) => [...fate.kept, ...fate.moved].some((g) => g.vmid === id));
    if (may.length < ids.length) throw new Error(`${ids.filter((id) => !may.includes(id)).map((id) => bad[id]).join('. ')}. Move ${ids.length - may.length === 1 ? 'it' : 'them'} by hand, or make a backup and remove ${ids.length - may.length === 1 ? 'it' : 'them'}, then try again.`);
    return { stay: [...(p.stay ?? []), ...may] };
  },
  async osds(f) {
    let x = f;
    const can = f.ceph?.no === '';
    // with its own disks still there, a copy that is missing now is missing somewhere else
    if (!can && f.osds.length >= gaveOsds(f) && f.osds.every((o) => o.up) && (f.cephMute || !f.ceph?.ok || f.ceph.short)) throw new Error('Ceph has fewer copies than it should already, or doesn\'t answer completely. Nothing was removed.');
    if (can) {
      if (f.osds.some((o) => o.isIn)) { say('Ceph starts to copy its data to the other nodes'); await inOut(f, 'out'); await nap(10); }
      // hours are fine as long as something moves
      for (let still = 0, last = -1; ;) {
        x = await now(f.node);
        const e = emptying(x), left = x.ceph?.moving ?? 0;
        if (e.state === 'done' || e.state === 'none') break;
        still = left === last || e.state === 'silent' ? still + 1 : 0; last = left;
        say(left ? `Ceph copies its data to the other nodes, ${left} placement groups to go` : 'Waiting for Ceph');
        if (still > 60) throw new Error(`${e.why || "Ceph's data stopped moving"}. Nothing was removed.`);
        await nap(10);
      }
    }
    const notes = await dropThem(x, !can, true, say);
    if (notes.length) say(notes.join('. '));
  },
  services: (f) => dropServices(f),
  async health(f, p) {
    // right after its services went, Ceph can take half a minute to answer completely
    let h: Health = { marks: [], red: [], old: [] };
    for (let i = 0; i < 12; i++) {
      say(i ? h.red[0] ?? '' : 'Reading the state of the cluster');
      const x = await now(f.node);
      h = healthOf(x, p, await readExtra(x, []), true);
      if (!h.red.length) return { did: { ...p.did, health: Date.now() / 1000 } };
      await nap(8);
    }
    throw new Error(`${h.red.join('. ')}. ${f.node} is still on.`);
  },
  async ha(_f, p) {
    await write('POST', '/cluster/ha/status/disarm-ha', { 'resource-mode': 'ignore' });
    await nap(12); // every node takes notice, or it could still restart itself
    return { did: { ...p.did, ha: Date.now() / 1000 } };
  },
  async out(f, p) {
    const n = f.node;
    if (f.here === n) throw new Error(`This page comes from ${n}. Open Easyvisor on another node.`);
    if (isOn(f)) {
      // someone may have paused it after the check
      if (Date.now() / 1000 - (p.did?.health ?? 0) > 60) await DO.health(f, p);
      say(`Shutting ${n} down`);
      await write('POST', `/nodes/${n}/status`, { command: 'shutdown' });
      let off = 0;
      for (let i = 0; i < 180 && off < 2; i++) { await nap(5); off = (await online(n)) === false ? off + 1 : 0; }
      if (off < 2) throw new Error(`${n} is still on after 15 minutes. Look at its screen.`);
    }
    say('Taking it out of the cluster');
    let why = '';
    for (let i = 0; i < 6; i++) { why = removeBlock(await now(n)); if (!why) break; await nap(5); }
    if (why) throw new Error(why);
    await write('DELETE', `/cluster/config/nodes/${encodeURIComponent(n)}`);
    await mark(await need(through(n, f.here)), n, 'removed');
  },
  async vote(f, p) {
    const v = p.vote!;
    if (!secret.vote) throw new Asks(`The root password of ${v.address} is needed again, because it isn't kept.`, 'password');
    const via = await need(through(f.node, f.here));
    try { await done(via, (await agentDo<{ upid: string }>(via, 'node_vote', { address: v.address, key: v.key, password: secret.vote }, 60)).upid); } finally { delete secret.vote; }
    return { vote: { ...v, set: Date.now() / 1000 } };
  },
  async unvote(f, p) {
    const via = await need(through(f.node, f.here)), r = await agentDo<{ upid?: string }>(via, 'node_vote', { remove: 1 }, 60);
    if (r.upid) await done(via, r.upid);
    return { vote: { ...p.vote!, set: 0 } };
  },
  async join(f) {
    const j = secret.join, via = await need(through(f.node, f.here));
    if (!j) throw new Asks('Enter the root password again. It is used once and not kept.', 'password');
    try { await done(via, (await agentDo<{ upid: string }>(via, 'host_join', { node: f.node, ...j }, 60)).upid); } finally { delete secret.join; }
    for (let i = 0; i < 24 && !(await online(f.node)); i++) await nap(5);
    const v = await opt<Row>(`/nodes/${f.node}/version`);
    return { was: { pve: String(v?.version ?? ''), ceph: '' } };
  },
  async update(f) {
    const n = f.node, up = f.run?.update;
    if (!(up && !up.problem && f.run?.done.update)) {
      await agentOn(n);
      if (BY_HAND) { const no = await lookUpdated(f); if (no) throw new Asks(no, 'update'); }
      else await done(n, (await agentDo<{ upid: string }>(n, 'node_update', {}, 40)).upid);
    }
    const x = await now(n);
    if (!x.run?.update?.restart || (x.uptime && x.now - x.uptime > x.run.update.at)) return;
    await restartIt(n);
    if (!BY_HAND) return;
    await agentOn(n);
    const no = await lookUpdated(await now(n));
    if (no) throw new Asks(no, 'update');
    if ((await now(n)).run?.update?.restart) throw new Error(`${n} restarted, but doesn't run its newest kernel. Look at which one it starts with.`);
  },
  async settings(f, p) {
    const n = f.node, groups = f.run?.clean ? ['ceph'] : savedGroups(f.saved!).map((g) => g.key).filter((k) => !p.leave?.includes(k));
    if (!f.run?.done.settings && groups.length) {
      await agentOn(n);
      if (groups.includes('ceph')) await haveDisks(f, ' Attach it, then try again.');
      await done(n, (await agentDo<{ upid: string }>(n, 'node_put', { groups }, 60)).upid, '', /had a problem/);
    }
    const x = await now(n);
    if (x.run?.after?.includes('restart') && x.run.done.settings && !(x.uptime && x.now - x.uptime > x.run.done.settings)) await restartIt(n);
    // it was added, but Ceph didn't let it in: the same as the button on the page with every step
    if (monStuck(x)) await cephDo(x, { what: 'count' }).catch(() => {});
    if (!groups.length) return { skip: [...(p.skip ?? []), 'settings'] };
  },
  async disk(f, p) {
    const n = f.node;
    for (;;) {
      const x = await now(n), want = gaveOsds(x) - (x.osds.length - downOsds(x).length);
      if (want <= 0) return { disk: null };
      const l = await diskChoices(x), got = pickDisks(l, want, x.saved?.disks.filter((d) => !d.system) ?? [], x.run?.plan?.disk ?? p.disk);
      if (!got?.length) throw new Asks(l.some((c) => !c.no) ? 'Choose a disk.' : `${n} has no disk that Ceph can use.`, 'disk');
      for (const c of got) {
        const before = x.osds.map((o) => o.id);
        if (c.holds) {
          say(`Erasing ${c.name}`);
          if (c.vg) await done(n, await write<string>('DELETE', `/nodes/${n}/disks/lvm/${encodeURIComponent(c.vg)}?cleanup-disks=1`));
          else await done(n, await write<string>('PUT', `/nodes/${n}/disks/wipedisk`, { disk: c.dev }));
        }
        say(`Adding ${c.name}`);
        await done(n, await write<string>('POST', `/nodes/${n}/ceph/osd`, { dev: c.dev }));
        say(`Waiting for Ceph to use ${c.name}`);
        for (let i = 0; i < 24; i++) { await nap(5); if ((await now(n)).osds.some((o) => o.up && !before.includes(o.id))) break; if (i === 23) throw new Error(`The new OSD on ${c.name} doesn't run. Look at it on the Ceph page of ${n}.`); }
      }
      await keep(f, { disk: null });
    }
  },
  async arm(_f, p) { await write('POST', '/cluster/ha/status/arm-ha'); return { did: { ...p.did, arm: Date.now() / 1000 } }; },
  async undisks(f, p) { return { disks: await shiftDisks(f, p.disks ?? [], 'from') }; },
  async back(f, p) {
    await refresh();
    const bad = Object.values(await moveAll(f, toBringBack(f, allGuests().filter((g): g is Res & { vmid: number } => g.vmid != null)) as Res[], [f.node]));
    if (bad.length) throw new Error(bad.join('. '));
    return { did: { ...p.did, back: Date.now() / 1000 } };
  },
};

/** Restart the node and wait until it is back. */
async function restartIt(n: string) {
  say(`Restarting ${n}`);
  await nap(2);
  await reboot(n);
  const from = Date.now();
  for (;;) {
    await nap(5);
    const st = await opt<Row>(`/nodes/${n}/status`), up = Number(st?.uptime) || 0, since = (Date.now() - from) / 1000;
    if (up && up < since && (await online(n))) break;
    if (since > 1200) throw new Error(`${n} isn't back 20 minutes after its restart. Look at its screen.`);
  }
  await nap(8);
  await refresh();
}

const cephStores = async () => ((await opt<Row[]>('/storage')) ?? []).filter((s) => ['rbd', 'cephfs'].includes(s.type) && !s.monhost).map((s) => String(s.storage));
/** The disks that guests have on this cluster's Ceph. `no`: why it can't be moved now. */
export async function disksOnCeph(): Promise<(MovedDisk & { node: string; no?: string })[]> {
  const ceph = await cephStores(), out: (MovedDisk & { node: string; no?: string })[] = [];
  await Promise.all(allGuests().map(async (g) => {
    const cfg = await opt<Row>(`/nodes/${g.node}/${g.type}/${g.vmid}/config`);
    for (const [k, v] of Object.entries(cfg ?? {})) {
      if (!/^((ide|sata|scsi|virtio|efidisk|tpmstate|mp)\d+|rootfs)$/.test(k) || /media=cdrom/.test(String(v))) continue;
      const store = String(v).replace(/^(file|volume)=/, '').split(':')[0], m = /size=(\d+(?:\.\d+)?)([KMGT]?)/.exec(String(v));
      if (!ceph.includes(store)) continue;
      out.push({ vmid: g.vmid!, type: g.type, node: g.node!, disk: k, from: store, to: '', name: g.name ?? String(g.vmid), size: m ? +m[1] * 1024 ** ' KMGT'.indexOf(m[2] || ' ') : undefined,
        no: g.type === 'lxc' && g.status === 'running' ? 'shut it down first' : k.startsWith('tpmstate') && g.status === 'running' ? 'shut it down first' : g.template ? 'a template' : undefined });
    }
  }));
  return out.sort((a, b) => a.vmid - b.vmid || a.disk.localeCompare(b.disk));
}
/** Move the chosen disks off Ceph, or back. Those that are there already are left alone, so it can be tried again. */
async function shiftDisks(f: Facts, l: MovedDisk[], way: 'to' | 'from'): Promise<MovedDisk[]> {
  const bad: string[] = [];
  await refresh();
  let all = l;
  for (const [i, d] of l.entries()) {
    if (d.at === way || (way === 'from' && !d.at)) continue;
    const g = allGuests().find((x) => x.vmid === d.vmid && x.type === d.type);
    if (!g) { all = all.filter((x) => x !== d); continue; }
    say(`${d.name}, ${d.disk} to ${d[way]}`, i / l.length);
    try {
      const cfg = await get<Row>(`/nodes/${g.node}/${g.type}/${g.vmid}/config`);
      if (!String(cfg[d.disk] ?? '').replace(/^(file|volume)=/, '').startsWith(`${d[way]}:`))
        await done(g.node!, await write<string>('POST', `/nodes/${g.node}/${g.type}/${g.vmid}/${g.type === 'lxc' ? 'move_volume' : 'move_disk'}`, { [g.type === 'lxc' ? 'volume' : 'disk']: d.disk, storage: d[way], delete: 1 }), d.name);
      all = all.map((x) => (x.vmid === d.vmid && x.disk === d.disk ? { ...x, at: way } : x));
      await keep(f, { disks: all });
    } catch (e) { bad.push(`${d.name}, ${d.disk}: ${plain(e)}`); }
  }
  if (bad.length) throw new Error(bad.join('. '));
  return all;
}
export async function diskChoices(f: Facts): Promise<Choice[]> {
  const { disks, stacks } = await readDisks(f.node);
  if (!disks) throw new Error(`Couldn't read the disks of ${f.node}.`);
  return mindKept(choices(disks, stacks, f.osds.map((o) => o.id)), disks, f.saved?.disks ?? []);
}

// ---- going through them

/** Do what comes next until there is nothing left to do, someone pauses it, or something is wrong. */
export async function drive(node: string): Promise<void> {
  if (runner.busy) return;
  const locks = navigator.locks;
  // only one tab of this browser at a time; the cluster keeps other browsers out
  if (locks) await locks.request(`ev-rebuild-${node}`, { ifAvailable: true }, (l) => (l ? work(node) : undefined));
  else await work(node);
}
async function work(node: string) {
  Object.assign(runner, { node, busy: true, pause: false, say: '', share: null });
  try {
    for (;;) {
      const f = await now(node), p = f.run?.plan;
      if (!p?.on || p.by !== me()) return;
      const k = nextStep(f, p);
      if (!k) { await keep(f, { on: 0, stop: null }); changed(); return; }
      if (runner.pause) { await keep(f, { on: 0 }); changed(); return; }
      const from = Date.now();
      let q = await keep(f, { step: k, since: f.now, stop: null });
      say('');
      changed();
      try {
        const change = (await DO[k](f, q)) || {};
        q = await keep(f, { ...change, took: { ...q.took, [k]: Math.round((Date.now() - from) / 1000) + (q.took?.[k] ?? 0) } });
      } catch (e) {
        await keep(f, { on: 0, stop: { step: k, why: plain(e), ...(e instanceof Asks ? { ask: e.ask } : {}) } });
        changed();
        return;
      }
      changed();
    }
  } catch (e) {
    // it can't even be noted, such as when no node answers for a moment
    if (!/Another window/.test(plain(e))) void ask({ level: 'block', title: `The rebuild of ${node} stopped`, body: plain(e) });
  } finally { Object.assign(runner, { busy: false, pause: false, say: '', share: null }); changed(); }
}
export async function goOn(f: Facts, change: Partial<Plan> = {}, take = false) {
  try { await keep(f, { on: 1, stop: null, ...change }, take); } catch (e) { await ask({ level: 'block', title: "Couldn't go on", body: plain(e) }); changed(); return; }
  changed();
  void drive(f.node);
}
export async function takeOverHere(f: Facts) {
  if (!(await ask({ level: 'quick', title: 'Go on in this window?', ok: 'Go on here', body: 'Another browser works through this rebuild. Only go on here if that one was closed. Otherwise the step it is at could be done twice.' }))) return;
  await goOn(f, {}, true);
}
export async function pauseIt(f: Facts) { if (runner.busy) runner.pause = !runner.pause; else { try { await keep(f, { on: 0 }); } catch { /* shown by the next look */ } changed(); } }

// ---- the check before it

/** Put the agent on every node, after asking once. */
async function agentsOn(ns: string[]) {
  let answer: Promise<boolean> | null = null;
  const may: InstallAsk = () => (answer ??= ask({ level: 'quick', title: 'Put the Easyvisor agent on the nodes?', ok: 'Install and go on', body: `A rebuild needs it on every node (${ns.join(', ')}), and at least one of them has none or an older version. It is one small script.`, facts: [{ t: `Goes to ${AGENT_PATH}, version ${AGENT_VERSION}. Everyone on the node can run it, only root can change it` }] }));
  for (const n of ns) if (!(await startAgent(n, may))) throw new AgentError("Nothing was started: this needs Easyvisor's agent.");
}
/** What only the check reads. `ns`: nodes whose agents matter. */
export async function readExtra(f: Facts, ns: string[]): Promise<Extra> {
  const has = Object.fromEntries(await Promise.all(ns.map(async (n) => [n, await lookAgent(n).catch(() => false)] as const)));
  const c = f.ceph ? await readCeph() : null, gs = resOf(f).filter((g) => g.status === 'running');
  const lost = f.ceph && f.osds.length ? await cephDo(f, { what: 'check' }).then((r) => ({ only: Number(r.only) || 0, pause: Number(r.pause) || 0 }), () => null) : { only: 0, pause: 0 };
  const web = ns.length && isOn(f) && !f.run?.clean ? await agentDo<{ list: { path: string }[] }>(f.node, 'node_find', { path: WEB_DIR }, 30).then((r) => r.list.some((e) => e.path === `${WEB_DIR}/easyvisor-web`), () => false) : false;
  const free = others(f).map((node) => { const r = cluster.resources.find((x) => x.type === 'node' && x.node === node); return { node, free: r?.status === 'online' ? (r.maxmem ?? 0) - (r.mem ?? 0) : 0 }; });
  const where = spread(gs.map((g) => ({ vmid: g.vmid!, mem: g.maxmem ?? 0 })), free);
  return { web, agents: Object.fromEntries(ns.map((n) => [n, has[n] ? AGENT_VERSION : agents[n]?.version ?? ''])), want: AGENT_VERSION, check: lost, room: gs.filter((g) => !where[g.vmid!]).map((g) => g.name ?? String(g.vmid)), mgrOff: (c?.svcs ?? []).filter((s) => s.kind === 'mgr' && !s.up && s.host !== f.node).map((s) => s.host) };
}
/** The cluster remembers from here on that this node is being rebuilt. Nothing changes on it. */
export async function start(node: string, here: string | undefined, clean: boolean): Promise<void> {
  const via = await need(through(node, here));
  if ((await agentDo<{ runs: Record<string, Run> }>(via, 'node_saved', {}, 30)).runs[node]) return;
  const c = await readCeph();
  if (c && (c.state === 'down' || c.state === 'error' || c.unread.length)) throw new Error("Ceph doesn't answer completely, so it isn't clear what this node does for it.");
  const osds = (c?.osds ?? []).filter((x) => x.host === node).map((x) => x.id), services = (c?.svcs ?? []).filter((s) => s.host === node).map((s) => [s.kind, s.name]);
  await agentDo<Run>(via, 'node_mark', { node, what: 'start', clean: clean ? 1 : 0, ceph: { osds, services } }, 40);
}
/** What was chosen before anything has begun; this page keeps it until then. */
export const drafts = $state<Record<string, { clean?: boolean; plan: Partial<Plan> }>>({});
export const planNow = (f: Facts): Plan => ({ ...(f.run ? {} : drafts[f.node]?.plan), ...f.run?.plan });
/** Note a choice, in the cluster once it has begun. */
export async function choose(f: Facts, c: Partial<Plan>) {
  if (f.run) await keep(f, c); else drafts[f.node] = { ...drafts[f.node], plan: { ...drafts[f.node]?.plan, ...c } };
}
/** Whether its old settings come back, and what happens to the disks of its OSDs. */
export function changeWhat(f: Facts) {
  const was = f.run ? !!f.run.clean : !!drafts[f.node]?.clean, kept = stays(f);
  openForm({
    title: `What happens to ${f.node}`, ok: 'Use this',
    fields: [
      { k: 'how', label: 'What comes back', type: 'select', wide: true, def: was ? 'clean' : 'all', options: [['all', 'Everything: its settings are saved and put back'], ['clean', 'Clean: it only joins the cluster and Ceph again']], help: 'Clean saves none of its settings' },
      ...(f.osds.length ? [{ k: 'keep', label: 'Keep its Ceph disks as they are', type: 'check' as const, wide: true, more: true, def: kept ? '1' : '', help: "Ceph then has less to copy afterwards. The disks must not be touched by the installation, and Ceph can't take any other disks in their place" }] : []),
    ],
    submit: async (v, ctx) => {
      const clean = v.how === 'clean', keepIt = !!v.keep;
      if (!f.run && keepIt === kept) { drafts[f.node] = { plan: drafts[f.node]?.plan ?? {}, clean }; return; }
      const via = await need(through(f.node, f.here)), plan = planNow(f);
      if (f.run && clean !== was) await agentDo(via, 'node_mark', { node: f.node, what: 'forget' }, 20);
      ctx.say('Reading what Ceph runs there…');
      await start(f.node, f.here, clean);
      if (keepIt && (!kept || clean !== was)) await keepDisks(f);
      else if (!keepIt && kept) { await cephDo(f, { what: 'release' }); await mark(via, f.node, 'move'); }
      if (Object.keys(plan).length) await keep({ ...f, run: undefined }, plan);
    },
    done: changed,
  });
}
/** What else is on the node, for the wizard that saves more. */
export type Found = { path: string; files: number; bytes: number; dir: number; package?: string; web?: number; more?: number };
export const findMore = async (f: Facts) => { await need(f.node, true); return agentDo<{ found: Found[]; file: number; all: number }>(f.node, 'node_find', {}, 60); };
export const lookIn = (f: Facts, path: string) => agentDo<{ path: string; list: { path: string; dir: number; bytes?: number }[]; more: number }>(f.node, 'node_find', { path }, 40);
/** How big one of them is. */
export const weighIt = (f: Facts, path: string) => agentDo<{ files: number; bytes: number; dir: number; more?: number }>(f.node, 'node_find', { weigh: path }, 40);
/** Where big folders can go: storages with files that the node shares, and folders of the other nodes. */
export async function placesFor(f: Facts): Promise<{ id: string; store: string; node?: string; free: number; kind: string }[]> {
  await refresh();
  const l = cluster.resources.filter((r) => r.type === 'storage' && r.status === 'available' && ['dir', 'nfs', 'cifs', 'cephfs'].includes(r.plugintype ?? ''));
  // what the storage pages show: a file system keeps some of its space for itself
  const avail: Record<string, number> = {};
  await Promise.all([...new Set(l.map((r) => r.node!))].map(async (n) => { for (const s of (await opt<Row[]>(`/nodes/${n}/storage`)) ?? []) if (s.avail !== undefined) avail[`${s.storage}@${n}`] = Number(s.avail); }));
  const free = (r: Res) => avail[`${r.storage}@${r.node}`] ?? (r.maxdisk ?? 0) - (r.disk ?? 0);
  return [
    ...l.filter((r) => r.shared && r.node === f.node).map((r) => ({ id: r.storage!, store: r.storage!, free: free(r), kind: 'Shared storage' })),
    ...l.filter((r) => !r.shared && r.plugintype === 'dir' && r.node !== f.node).map((r) => ({ id: `${r.storage}@${r.node}`, store: r.storage!, node: r.node!, free: free(r), kind: `${r.node} has to stay on anyway` })),
  ];
}
/** The web server is saved unless someone left it out: on evtest it was forgotten, and its services came back without it. */
async function saveWeb(f: Facts) {
  const had = f.saved?.big ?? [], places = await placesFor(f), { bytes } = await weighIt(f, WEB_DIR), id = (b: { store: string; node?: string }) => (b.node ? `${b.store}@${b.node}` : b.store);
  const fit = places.filter((p) => p.free > bytes * 1.5), was = had.find((b) => b.path === WEB_DIR);
  const at = fit.find((p) => was && p.id === id(was)) ?? fit.sort((a, b) => Number(!!a.node) - Number(!!b.node) || b.free - a.free)[0];
  if (at) await keep(f, { big: [...had.filter((b) => b.path !== WEB_DIR), { path: WEB_DIR, store: at.store, ...(at.node ? { node: at.node } : {}) }] });
}
/** Begin if nothing is under way, bring the agent and the package lists up to date, and look at everything. */
export async function checkCluster(node: string, clean: boolean, tell: (t: string) => void, draft: Partial<Plan> = {}): Promise<{ f: Facts; x: Extra }> {
  tell('Reading the cluster…');
  let l = await look(node, 'rebuild');
  if (!l) throw new Error("Couldn't read the cluster's state.");
  const ns = l.seen.members.filter((m) => m.online).map((m) => m.name);
  tell('Starting the agent on the nodes…');
  await agentsOn(ns);
  await start(node, l.seen.here, clean);
  tell('Asking for the newest updates…');
  await Promise.all(ns.filter((n) => n !== node).map(async (n) => { try { await waitTask(n, await write<string>('POST', `/nodes/${n}/apt/update`), 600); } catch { /* what can't be read is said by the check */ } }));
  tell('Checking the cluster…');
  await refresh();
  l = await look(node, 'rebuild');
  if (!l?.facts?.run) throw new Error(l?.bad || "Couldn't read how far it is.");
  if (!l.facts.run.plan && Object.keys(draft).length) await keep(l.facts, draft);
  delete drafts[node];
  const x = await readExtra(l.facts, ns.filter((n) => n !== node));
  if (x.web && !l.facts.run.plan?.big) await saveWeb(l.facts).catch(() => { /* the check says that it isn't saved */ });
  return { f: l.facts, x };
}

// ---- the questions

/** The one confirmation for the whole first part. */
export async function takeOut(f: Facts, x: Extra) {
  const n = f.node, p = f.run?.plan ?? {}, fate = guestFate(f), facts: Fact[] = [], rest = others(f), q = quorumAfter(f), can = f.ceph?.no === '';
  const name = (l: { name?: string; vmid: number }[]) => and(l.map((g) => g.name || String(g.vmid)));
  if (f.guests.length) facts.push({ t: `Moved to other nodes: ${name(f.guests)}. ${f.guests.some((g) => g.type === 'lxc' && g.status === 'running') ? 'Containers restart on the way' : 'They keep running'}` });
  if (fate.lost.length && f.saved) facts.push({ k: 'w', t: `If one of these can't be moved, it stops and asks, because its disk would be erased: ${name(fate.lost)}` });
  if (f.osds.length && stays(f)) facts.push({ k: 'w', t: `Don't erase the disks of ${and(f.osds.map((o) => `osd.${o.id}`))} during the installation. Ceph uses them again as they are` });
  else if (f.osds.length) facts.push({ k: 'b', t: `Erased: the Ceph disks of ${n} (${and(f.osds.map((o) => `osd.${o.id}`))}). ${can ? 'Ceph copies their data to the other nodes first, which can take hours' : `Ceph has a copy less until ${n} is back and its disks are filled again. If another disk or node fails before that, guests can freeze and data can be lost`}` });
  if (x.check?.pause) facts.push({ k: 'b', t: `Guests on Ceph freeze until ${n} is back` });
  const tight = p.vote ? '' : p.ha && noneToSpare(f) ? `Until ${n} is back, no other node may go off (${rest.join(', ')}). If one does, nothing can be changed, and guests on Ceph can freeze. Install ${n} right away, and don't leave it off overnight` : noneToSpare(f);
  if (tight) facts.push({ k: 'w', t: tight }); else facts.push({ t: `${q.left} nodes are left, and ${q.need} of them must be on` });
  if (x.web && !p.big?.some((b) => b.path === WEB_DIR)) facts.push({ k: 'b', t: `Easyvisor's web server on ${n} isn't saved, so the new installation erases it` });
  if (p.ha) facts.push({ k: 'w', t: 'HA is off meanwhile: guests are not started elsewhere when a node fails' });
  facts.push({ t: `At the end ${n} is shut down. Its system disk is not touched before you install it again` });
  if (!(await ask({ level: 'typed', danger: true, name: n, ok: `Take ${n} out`, title: `Take ${n} out of the cluster?`, facts, body: 'The steps go on by themselves from here, in this window. You can pause after each one.' }))) return;
  // the check may have been a while ago
  try {
    const y = await now(n), h = healthOf(y, p, await readExtra(y, []));
    if (h.red.length) throw new Error(`${h.red.join('. ')}. Nothing was changed.`);
  } catch (e) { await ask({ level: 'block', title: `${n} can't be taken out now`, body: plain(e) }); changed(); return; }
  await goOn(f, { go: f.now, skip: [], did: {}, took: {}, stay: [], installed: 0 });
}

const passwordHelp = 'It is used once and not kept';
/** The computer that votes meanwhile. Its key is looked at now, and the password kept in this page until it is connected. */
export function voteForm(f: Facts, again?: { address: string }) {
  openForm({
    title: again ? `Password of ${again.address}` : 'Let a Linux computer vote', ok: again ? 'Go on' : 'Look at it', long: true,
    intro: again ? undefined : `Any Linux computer that stays on and isn't a guest of this cluster, such as a Raspberry Pi or a NAS. Run this on it first: apt install corosync-qnetd. On Windows or a Mac it needs a virtual machine with Linux. It is connected once ${f.node} is out, and disconnected before ${f.node} joins again.`,
    fields: [
      ...(again ? [] : [{ k: 'address', label: 'Its address', req: true, check: addressBad, help: 'All nodes have to reach it' }]),
      { k: 'password', label: 'Its root password', type: 'password' as const, req: true, help: `${passwordHelp}. Root has to be allowed to sign in over SSH with a password while it is connected` },
    ],
    submit: async (v, ctx) => {
      const via = await need(through(f.node, f.here)), address = again?.address ?? v.address.trim();
      ctx.say('Looking for it…');
      const h = await agentDo<{ key: string; fingerprint: string }>(via, 'host_look', { address }, 40);
      if (!(await ask({ level: 'quick', title: 'Is this the right computer?', ok: 'Yes, use it', pre: h.fingerprint, body: `The machine at ${address} shows this key. To be sure, compare it with what this says on its own screen: ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` }))) throw new Error('Nothing was changed.');
      secret.vote = v.password;
      if (again) await keep(f, { on: 1, stop: null, vote: { address, key: h.key } }); else await keep(f, { vote: { address, key: h.key } });
    },
    done: () => { changed(); if (again) void drive(f.node); },
  });
}
export async function setHa(f: Facts, off: boolean) {
  if (off && !(await ask({ level: 'quick', title: `Turn HA off while ${f.node} is away?`, ok: 'Turn it off', body: `Nodes then don't restart by themselves when the majority is lost. Guests aren't started elsewhere either when a node fails. It is turned off right before ${f.node} is shut down, and on again when it is back.` }))) return;
  try { await choose(f, { ha: off ? 1 : 0 }); } catch (e) { await ask({ level: 'block', title: 'Nothing was changed', body: plain(e) }); }
  changed();
}
export async function change(f: Facts, c: Partial<Plan>) { try { await keep(f, c); } catch (e) { await ask({ level: 'block', title: 'Nothing was changed', body: plain(e) }); } changed(); }

export function offCeph(f: Facts, l: Awaited<ReturnType<typeof disksOnCeph>>, stores: string[]) {
  const was = f.run?.plan?.disks ?? [], id = (d: { vmid: number; disk: string }) => `${d.vmid}/${d.disk}`, can = l.filter((d) => !d.no), no = l.filter((d) => d.no);
  const res = (s: string) => cluster.resources.filter((r) => r.type === 'storage' && r.storage === s && r.status === 'available');
  const free = (s: string) => Math.min(...res(s).map((r) => (r.maxdisk ?? 0) - (r.disk ?? 0)));
  const picked = (v: Record<string, string>) => can.filter((d) => list(v.disks).includes(id(d)));
  openForm({
    title: "Move guests' disks off of Ceph", ok: 'Choose these', intro: `They are copied to another storage before ${f.node} goes, and back to Ceph when it is back. Guests with all their disks elsewhere don't need Ceph meanwhile.`,
    warn: () => (no.length ? `Can't be moved now: ${no.map((d) => `${d.name}, ${d.disk} (${d.no})`).join(', ')}` : undefined),
    fields: [
      { k: 'disks', label: 'Disks', type: 'multi', options: can.map((d): Opt => [id(d), `${d.name}, ${d.disk}${d.size ? `, ${size(d.size)}` : ''}`]), def: was.map(id).join(','), wide: true },
      { k: 'to', label: 'To', type: 'select', req: true, def: was[0]?.to ?? stores[0], options: stores.map((s): Opt => [s, `${s}, ${size(free(s))} free`]), check: (x, v) => (picked(v).reduce((a, d) => a + (d.size ?? 0), 0) > free(x) ? 'There is not enough room for these disks.' : undefined) },
    ],
    submit: async (v) => { await keep(f, { disks: picked(v).map(({ vmid, type, disk, from, name, size: s }) => ({ vmid, type, disk, from, to: v.to, name, size: s })) }); },
    done: changed,
  });
}
/** Storages beside Ceph that every node offers for guests' disks. */
export async function storesBeside(f: Facts): Promise<string[]> {
  const ceph = await cephStores(), ns = others(f), l = cluster.resources.filter((r) => r.type === 'storage' && r.status === 'available' && /images/.test(r.content ?? '') && !ceph.includes(r.storage!));
  // a shared one first: guests can still move between nodes with their disks there
  l.sort((a, b) => Number(b.shared ?? 0) - Number(a.shared ?? 0));
  return [...new Set(l.map((r) => r.storage!))].filter((s) => ns.every((n) => l.some((r) => r.storage === s && r.node === n)));
}

/** Its address and password were entered: look at its key, ask, and let the rest run. */
export async function bringBack(f: Facts, v: { address: string; password: string; net: boolean }, tell: (t: string) => void): Promise<boolean> {
  const n = f.node, address = v.address.trim();
  const via = await need(through(n, f.here));
  tell('Looking for it…');
  const h = await agentDo<{ key: string; fingerprint: string }>(via, 'host_look', { address }, 40);
  tell('');
  if (!(await ask({ level: 'quick', title: `Is this ${n}?`, ok: `Let ${n} join`, pre: h.fingerprint, body: `The machine at ${address} shows this key. To be sure, compare it with what this says on its own screen: ssh-keygen -lf /etc/ssh/ssh_host_${h.key.startsWith('ssh-ed25519') ? 'ed25519' : h.key.startsWith('ssh-rsa') ? 'rsa' : 'ecdsa'}_key.pub`,
    facts: [{ t: `${n} takes over the cluster's users, storage list and firewall rules` }, { t: 'If the keys differ, another machine answers at this address and would get the password' }] }))) return false;
  secret.join = { address, key: h.key, password: v.password, net: v.net ? 1 : 0 };
  await goOn(f, { installed: 1, on: 1 });
  return true;
}
export async function eraseAndUse(f: Facts, c: Choice) {
  const name = c.name;
  if (c.holds && !(await ask({ level: 'typed', danger: true, name, ok: 'Erase and use it', title: `Erase ${name} on ${f.node}?`, body: [c.name, c.size ? size(c.size) : '', c.model].filter(Boolean).join(', '), facts: [{ k: 'b', t: `${c.holds} This can't be undone` }] }))) return;
  await goOn(f, { disk: { dev: c.dev, erase: 1 } });
}
export function pickDisk(f: Facts, l: Choice[]) {
  const can = l.filter((c) => !c.no), of = (dev: string) => can.find((c) => c.dev === dev);
  openForm({
    title: 'Which disk is for Ceph?', ok: 'Use this disk', intro: `These are the disks of ${f.node} that nothing uses. Whatever is on the one you choose is erased.`,
    fields: [{ k: 'dev', label: 'Disk', type: 'select', req: true, wide: true, def: can[0]?.dev, options: can.map((c): Opt => [c.dev, [c.name, size(c.size), c.model, c.holds ? 'not empty' : 'empty'].filter(Boolean).join(', ')]) }],
    submit: async () => {}, done: (v) => { const c = of(v.dev); if (c) void eraseAndUse(f, c); },
  });
}
/** Go on without giving Ceph its disk. */
export async function withoutDisk(f: Facts) { await skipOsds(f); const x = await now(f.node).catch(() => null); if (x?.run?.done.osds) await goOn(x, { disk: null }); }
