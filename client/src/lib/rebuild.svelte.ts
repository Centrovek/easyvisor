// Removing and rebuilding nodes: reads what the page needs and does what its
// buttons say. The rules are in lib/rebuildrules.ts.
import { changed, get, opt, taskOk, waitTask, write } from './api';
import { AgentError, agentDo, canStartAgent, lookAgent, startAgent } from './agent.svelte';
import { askInstall } from './agentask';
import { ask, type Fact } from './confirm.svelte';
import { guestCell, openForm, list, type Opt } from './form.svelte';
import { mostCopies, readCeph } from './ceph';
import { said } from './lang';
import { absorbBlock, holding, isEc, KIND, losingService, rulesPerDisk, type Pgs, type Svc } from './cephrules';
import { armed } from './ha';
import { inMaint } from './maintenance';
import { addOsd, finish as finished, goneAnyway, power, safety } from './cephforms';
import { allGuests, guests, nodes, type Res } from './cluster.svelte';
import { openMigrate } from './migrate.svelte';
import { nodeDialog, powerState } from './power';
import { plain } from './rights';
import { openConsole } from './consoles.svelte';
import { BY_HAND, UPDATE_COMMAND, addressBad, downOsds, inCluster, isOn, mentions, missingDisks, noneToSpare, olderThan, paths, pathsBad, removeDialog, restartFacts, restartUnderWay, savedGroups, stillToUpdate, without, type Facts, type Run, type Saved, type SavedAll, type UpdateLook } from './rebuildrules';

type Row = Record<string, any>;
const warns = (l: string[]): Fact[] => l.map((t) => ({ k: 'w', t }));
const fail = (title: string, e: unknown) => ask({ level: 'block', title, body: plain(e) });
export const ROOT = 'Only root@pam can remove or rebuild a node.';
export const mayDo = () => (canStartAgent() ? '' : ROOT);

/** The node to work through: the one this page comes from, or another that is on. Never the one it is about. */
export function through(node: string, here?: string): string | undefined {
  const on = nodes().filter((n) => n.status === 'online' && n.node !== node).map((n) => n.node!);
  return here && on.includes(here) ? here : on[0];
}

/** What the agent on `via` knows about saved settings and rebuilds. Null when it isn't known to be there. Only `install`, for a button, opens a shell to find out. */
export async function readSaved(via: string | undefined, install = false): Promise<SavedAll | null> {
  if (!via || !canStartAgent()) return null;
  if (!(await (install ? startAgent(via, askInstall(via, 'go on')) : lookAgent(via)))) return null;
  return agentDo<SavedAll>(via, 'node_saved', {}, 30);
}

/** The same from whichever node has a running agent, because every node has what was saved. `via`: the one that answered. */
export async function findSaved(node: string, here?: string, install = false): Promise<{ via?: string; all: SavedAll | null }> {
  const first = through(node, here);
  if (install) return { via: first, all: await readSaved(first, true) };
  let bad: unknown;
  for (const via of new Set([first, ...nodes().filter((n) => n.status === 'online' && n.node !== node).map((n) => n.node!)])) {
    try { const all = await readSaved(via); if (all) return { via, all }; } catch (e) { bad ??= e; }
  }
  if (bad) throw bad;
  return { via: first, all: null };
}

/** When Restart was pressed here, per node. */
const restarts = new Map<string, number>();
export async function reboot(node: string) {
  restarts.set(node, Date.now());
  changed();
  try { await write('POST', `/nodes/${node}/status`, { command: 'reboot' }); } catch (e) { restarts.delete(node); changed(); throw e; }
}
function restarting(node: string, online: boolean, uptime?: number): boolean {
  const at = restarts.get(node), yes = restartUnderWay(at === undefined ? undefined : (Date.now() - at) / 1000, online, uptime);
  if (!yes) restarts.delete(node);
  return yes;
}

export type Seen = { /** the cluster's name */ name: string; here?: string; members: Facts['members']; quorate: boolean; clustered: boolean; ips: Record<string, string> };
export async function readMembers(): Promise<Seen | null> {
  const [st, conf] = await Promise.all([opt<Row[]>('/cluster/status'), opt<Row[]>('/cluster/config/nodes')]);
  if (!st) return null;
  const on = st.filter((x) => x.type === 'node'), c = st.find((x) => x.type === 'cluster');
  // the settings count, not who was seen lately
  const names = conf?.length ? conf.map((x) => String(x.node ?? x.name)) : on.map((x) => String(x.name));
  return { name: String(c?.name ?? ''), here: on.find((x) => x.local)?.name, clustered: !!c, quorate: !!c?.quorate, members: names.sort((a, b) => a.localeCompare(b)).map((name) => ({ name, online: !!on.find((x) => x.name === name)?.online })), ips: Object.fromEntries(on.map((x) => [x.name, x.ip])) };
}

/** What HA does with guests of a node that shuts down. */
async function shutdownPolicy(): Promise<string> {
  const dc = await opt<Row>('/cluster/options');
  return (typeof dc?.ha === 'string' ? /shutdown_policy=(\w+)/.exec(dc.ha)?.[1] : dc?.ha?.shutdown_policy) ?? 'conditional';
}
/** What each node can hold for Ceph. */
function roomOf(c: NonNullable<Awaited<ReturnType<typeof readCeph>>>, crush: string): NonNullable<NonNullable<Facts['ceph']>['room']> {
  const loose = rulesPerDisk(crush), copies = mostCopies(c), sum = (l: Row[], k: string) => l.reduce((a, o) => a + (Number(o[k]) || 0), 0);
  const hosts = c.hosts.filter((h) => h.osds.length).map((h) => ({ name: h.name, size: sum(h.osds.filter((o) => o.up && o.isIn), 'total_space'), up: h.osds.some((o) => o.up && o.isIn) }));
  return { copies, per: sum(c.osds, 'bytes_used') / Math.max(1, Math.min(copies, hosts.filter((h) => h.up).length)), byHost: !!crush && !c.pools.some((p) => isEc(p) || loose.includes(p.crush_rule_name)), hosts };
}
let sorting = 0;
/** Ceph sorts itself out after every change of its disks. Data that waits for that isn't gone, unless it takes long. */
function brief(p: Pgs): boolean {
  if (!p.lost || p.lost !== p.passing) { sorting = 0; return false; }
  sorting ||= Date.now();
  return Date.now() - sorting < 60_000;
}
export async function readFacts(node: string, mode: Facts['mode'], seen: Seen, all: SavedAll | null): Promise<Facts> {
  const [res, ha, rules, repl, stores, jobs, ceph, qd, policy, haNow] = await Promise.all([
    opt<Res[]>('/cluster/resources'), opt<Row[]>('/cluster/ha/resources'), opt<Row[]>('/cluster/ha/rules'), opt<Row[]>('/cluster/replication'), opt<Row[]>('/storage'), opt<Row[]>('/cluster/backup'), readCeph(), opt<Row>('/cluster/config/qdevice'), shutdownPolicy(), opt<Row[]>('/cluster/ha/status/current'),
  ]);
  const unread = ([['the list of guests', res], ['what HA manages', ha], ['the HA rules', rules], ['the replication jobs', repl], ['the storage list', stores], ['the backup jobs', jobs], ['how HA is', haNow]] as const).filter(([, x]) => !x).map(([n]) => n as string);
  const gave = all?.runs[node]?.ceph, hadCeph = !!gave && gave.osds.length + gave.services.length > 0 && !all?.runs[node]?.done.ceph;
  // no Ceph at all isn't believed when nobody could be asked, or when this node ran some of it
  const cephMute = !ceph || (ceph.state === 'none' ? hadCeph : ceph.state === 'down' || ceph.state === 'error' || ceph.unread.length > 0);
  if (!ceph || (cephMute && !ceph.unread.length)) unread.push("Ceph's state");
  else if (ceph?.unread.length) unread.push(`Ceph's ${ceph.unread.map(said).join(', ')}`);
  const c = ceph && ceph.state !== 'none' ? ceph : null, mine = c?.osds.some((o) => o.host === node);
  const crush = c && c.state === 'ok' && (mine || mode === 'rebuild') ? String((await opt<string>(`/nodes/${c.via}/ceph/crush`)) ?? '') : '';
  const self = (res ?? []).find((r) => r.type === 'node' && r.node === node);
  // while it is out nobody looks at them
  const run = all?.runs[node], on = seen.members.filter((m) => m.online).map((m) => m.name), ask = mode === 'rebuild' && (!run?.done.removed || on.includes(node));
  const vers = Object.fromEntries(ask ? await Promise.all(on.map(async (n) => {
    const [v, w] = await Promise.all([opt<Row>(`/nodes/${n}/version`), opt<Row[]>(`/nodes/${n}/apt/update`)]);
    return [n, { pve: String(v?.version ?? ''), ceph: c?.node[n]?.ver ?? '', waiting: w ? w.length : null }] as const;
  })) : []);
  return {
    vers,
    node, mode, here: seen.here, members: seen.members, quorate: seen.quorate, qdevice: !!qd && Object.keys(qd).length > 0, unread, cephMute,
    maint: haNow ? seen.members.filter((m) => m.name !== node && inMaint(haNow, m.name, res?.find((r) => r.type === 'node' && r.node === m.name)?.hastate)).map((m) => m.name) : [], agent: !!all,
    guests: (res ?? []).filter((r) => (r.type === 'qemu' || r.type === 'lxc') && r.node === node).map((r) => ({ vmid: r.vmid!, type: r.type, name: r.name, status: r.status })),
    ha: (ha ?? []).map((x) => x.sid), haMoves: policy === 'freeze' ? [] : (ha ?? []).filter((x) => x.state !== 'ignored').map((x) => x.sid), rules: (rules ?? []) as Facts['rules'], repl: (repl ?? []) as Facts['repl'], stores: (stores ?? []) as Facts['stores'], jobs: (jobs ?? []) as Facts['jobs'],
    svcs: (ceph?.svcs ?? []).filter((s) => s.host === node), osds: (ceph?.osds ?? []).filter((o) => o.host === node).map((o) => ({ id: o.id, up: o.up, isIn: o.isIn })),
    ceph: c ? { ok: c.state === 'ok' && c.pgs.known, short: c.pgs.short + c.pgs.lost, moving: c.pgs.moving, full: c.pgs.full, held: holding(c.flags), host: c.hosts.some((h) => h.name === node), no: mine ? absorbBlock(node, c.hosts, c.pools, crush) : '', installed: c.node[node]?.state === 'ok', lost: c.pgs.lost, brief: brief(c.pgs), room: roomOf(c, crush) } : undefined,
    cephAll: c ? { mons: c.svcs.filter((s) => s.kind === 'mon').map((s) => ({ host: s.host, up: s.up })), osds: c.osds.map((o) => ({ host: o.host, up: o.up })) } : undefined, haOff: ['disarmed', 'disarming'].includes(armed(haNow ?? [])?.state ?? ''), cluster: seen.name,
    saved: all?.saved[node], run: all?.runs[node], left: all?.left[node], uptime: self?.uptime, restarting: restarting(node, on.includes(node), self?.uptime), now: all?.now ?? Date.now() / 1000,
  };
}

/** Everything about one node, as it is now. Notes that it was removed, or joined, when that happened some other way. */
export async function look(node: string | undefined, mode: Facts['mode'], install = false): Promise<{ seen: Seen; all: SavedAll | null; via?: string; bad: string; facts: Facts | null } | null> {
  const seen = await readMembers();
  if (!seen) return null;
  let via: string | undefined, all: SavedAll | null = null, bad = '';
  if (nodes().length) { try { ({ via, all } = await findSaved(node ?? '', seen.here, install)); } catch (e) { bad = (e as Error).message; } }
  const run = node ? all?.runs[node] : undefined;
  if (all && run && via) {
    const m = seen.members.find((x) => x.name === node);
    try {
      if (!m && !run.done.removed) all.runs[node!] = await mark(via, node!, 'removed');
      else if (m?.online && run.done.removed && !run.done.joined) all.runs[node!] = await mark(via, node!, 'joined');
    } catch { /* the next look does it */ }
  }
  return { seen, all, via, bad, facts: node ? await readFacts(node, mode, seen, all) : null };
}

/** The agent on a node, installed if the person agrees. */
export async function need(node: string | undefined, saving = false): Promise<string> {
  if (!node) throw new AgentError('No other node is online.');
  if (!(await startAgent(node, saving ? askInstall(node, 'save') : askInstall(node, 'go on')))) throw new AgentError("Nothing was done: this needs Easyvisor's agent.");
  return node;
}

export const mark = (via: string, node: string, what: 'start' | 'removed' | 'joined' | 'guests' | 'ceph' | 'osds' | 'short' | 'move' | 'noupdate' | 'forget') => agentDo<Run>(via, 'node_mark', { node, what }, 20);

/** Begin a rebuild. The cluster remembers it, so any browser can go on with it. */
export function begin(node: string, here: string | undefined, then: () => void) {
  let notSaved = '', already = false;
  openForm({
    title: `Rebuild ${node}`, ok: 'Begin', long: true, intro: 'Nothing changes on the node yet. The next page shows every step.',
    fields: [{ k: 'how', label: 'What comes back', type: 'select', wide: true, def: 'all', options: [['all', 'Everything: its settings are saved now and put back'], ['clean', 'Clean: it only joins the cluster again']],
      help: 'Clean keeps none of its old settings. Ceph is a step of its own, which you can leave out' }],
    submit: async (v, ctx) => {
      const via = await need(through(node, here));
      // the page doesn't know about it when no agent was running. Beginning again would forget how far it is, and save the new installation over the old settings
      if ((await agentDo<SavedAll>(via, 'node_saved', {}, 30)).runs[node]) { already = true; return; }
      const c = await readCeph(), clean = v.how === 'clean';
      if (clean && c && (c.state === 'down' || c.state === 'error' || c.unread.length)) throw new Error("Ceph doesn't answer completely, so it isn't clear what this node does for it.");
      const osds = (c?.osds ?? []).filter((x) => x.host === node).map((x) => x.id), services = (c?.svcs ?? []).filter((s) => s.host === node).map((s) => [s.kind, s.name]);
      await agentDo<Run>(via, 'node_mark', { node, what: 'start', clean: clean ? 1 : 0, ceph: { osds, services } }, 40);
      // now, and not only from an older save. A node that is dead has nothing to save any more
      if (!clean && nodes().some((n) => n.node === node && n.status === 'online')) {
        try {
          ctx.say('Saving its settings…');
          const old = (await agentDo<SavedAll>(via, 'node_saved', {}, 30)).saved[node];
          await need(node, true);
          await agentDo<Saved>(node, 'node_save', { extra: old?.extra ?? [] }, 180);
        } catch (e) { notSaved = plain(e); }
      }
    },
    done: () => { then(); if (already) void ask({ level: 'block', title: `${node} is already being rebuilt`, body: 'Go on where it was. To begin again, press "Stop rebuilding…" first.' }); if (notSaved) void ask({ level: 'block', title: `The settings of ${node} weren't saved`, body: notSaved, facts: [{ t: 'The rebuild has begun. Save them in its first step' }] }); },
  });
}

// ---- saving

export function save(node: string, old?: Saved) {
  let left: string[] = [];
  openForm({
    title: `Save the settings of ${node}`, ok: 'Save',
    intro: `Saves what makes ${node} different from a new installation: network, hosts, package sources and the names of its packages, system settings, schedules, its own services and scripts, Linux users, pools and mounts, and what Ceph runs there. The other nodes keep it where only root can read it.`,
    fields: [{ k: 'extra', label: 'Also save these files or folders', type: 'textarea', wide: true, def: (old?.extra ?? []).join('\n'), check: pathsBad, placeholder: '/etc/nut', help: 'One full path per line. Settings and scripts, not data: all of it together can be 600 KB' }],
    submit: async (v) => {
      await need(node, true);
      const s = await agentDo<Saved>(node, 'node_save', { extra: paths(v.extra ?? '') }, 180);
      left = s.left;
    },
    done: () => { changed(); if (left.length) void ask({ level: 'block', title: 'Not everything was saved', facts: warns(left) }); },
  });
}

/** Save every node that is on, one after the other. Returns what went wrong. */
export async function saveAll(all: SavedAll | null, say: (t: string) => void): Promise<string[]> {
  const bad: string[] = [];
  let may: Promise<boolean> | null = null;
  const on = nodes().filter((n) => n.status === 'online').map((n) => n.node!);
  for (const n of on) {
    say(n);
    try {
      if (!(await startAgent(n, () => (may ??= ask({ level: 'quick', title: 'Put the Easyvisor agent on the nodes?', ok: 'Install and save', body: `Saving settings needs it on every node (${on.join(', ')}), and at least one of them has none or an older version. It is one small script.` }))))) throw new Error('it has no agent');
      const s = await agentDo<Saved>(n, 'node_save', { extra: all?.saved[n]?.extra ?? [] }, 180);
      bad.push(...s.left.map((l) => `${n}: ${l}`));
    } catch (e) { bad.push(`${n}: ${plain(e)}`); }
  }
  changed();
  return bad;
}

// ---- emptying it

export const moveAway = (f: Facts) => openMigrate(allGuests().filter((g) => g.node === f.node));

export function takeOver(f: Facts) {
  let not: string[] = [];
  const to = nodes().filter((n) => n.status === 'online' && n.node !== f.node).map((n): Opt => [n.node!, n.node!]);
  openForm({
    title: `Take over guests of ${f.node}`, ok: 'Take them over', danger: () => true,
    intro: `For guests whose disks are all on shared storage. Another node gets their settings, and you can start them there.`,
    warn: () => `Only do this when ${f.node} is really off. If it only lost its connection, a guest could run twice, which destroys its disks.`,
    fields: [
      { k: 'vms', label: 'Guests', type: 'multi', req: true, cell: guestCell, options: f.guests.map((g): Opt => [String(g.vmid), `${g.name ?? ''} (${g.vmid})`]), def: f.guests.map((g) => g.vmid).join(',') },
      { k: 'to', label: 'New node', type: 'select', req: true, options: to },
      { k: 'sure', label: `${f.node} is turned off, I checked`, type: 'check', req: true, def: '' },
    ],
    submit: async (v) => {
      if (!v.sure) throw new Error(`Check that ${f.node} is off first.`);
      const r = await agentDo<{ took: number[]; not: string[] }>(await need(through(f.node, f.here)), 'node_take', { node: f.node, to: v.to, vmids: list(v.vms).map(Number) }, 60);
      if (!r.took.length && r.not.length) throw new Error(r.not.join('. '));
      not = r.not;
    },
    done: () => { changed(); if (not.length) void ask({ level: 'block', title: 'Not all of them were taken over', facts: warns(not) }); },
  });
}

// ---- its OSDs: Ceph gets their data elsewhere first

const osdList = (f: Facts) => f.osds.map((x) => `osd.${x.id}`).join(', ');
export const cephDo = async (f: Facts, params: Row) => agentDo<Row>(await need(through(f.node, f.here)), 'node_ceph', { node: f.node, ...params }, 120);
/** Take its OSDs out, or in again. Through Proxmox while the node is on, so that it works without the agent. */
export async function inOut(f: Facts, what: 'in' | 'out') {
  if (!isOn(f)) { await cephDo(f, { what }); return; }
  for (const o of f.osds) if (o.isIn !== (what === 'in')) await write('POST', `/nodes/${f.node}/ceph/osd/${o.id}/${what}`);
}
export async function absorb(f: Facts) {
  const on = isOn(f);
  if (!(await ask({ level: 'quick', ok: on ? 'Move the data' : 'Rebuild the copies', title: on ? `Move Ceph's data off ${f.node}?` : `Rebuild the copies of ${f.node} on other nodes?`,
    body: on ? `Ceph copies everything on ${osdList(f)} to the other nodes and stops using these disks. They keep running meanwhile, and you can put them back in at any time.` : `Ceph makes new copies of what was on ${osdList(f)}, from the ones that the other nodes have.`,
    facts: [{ k: 'w', t: 'This can take hours and slows guests on Ceph down' }] }))) return;
  try { await inOut(f, 'out'); } catch (e) { await fail("Ceph didn't begin to copy", e); }
  changed();
}
export async function undo(f: Facts) {
  const kept = !!f.run?.done.short;
  if (!(await ask({ level: 'quick', ok: kept ? "Don't keep them" : 'Use them again', title: kept ? `Don't keep the OSDs of ${f.node} on their disks?` : `Let Ceph use ${osdList(f)} again?`, body: kept ? 'Ceph stops waiting for them. You can then let it move their data, or choose again.' : 'Ceph moves data onto them again.' }))) return;
  try {
    if (kept) { await cephDo(f, { what: 'release' }); await mark(await need(through(f.node, f.here)), f.node, 'move'); } else await inOut(f, 'in');
  } catch (e) { await fail('Nothing was changed', e); }
  changed();
}

/** The other nodes can't take the data. Go on with one copy less, unless that loses data. The disks are filled again after a rebuild; keeping them only saves that work, unless they may hold the last copy. */
export async function goShort(f: Facts) {
  const n = f.node, on = isOn(f), rebuild = f.mode === 'rebuild';
  let c: Row;
  try { c = await cephDo(f, { what: 'check' }); } catch (e) { await fail("Couldn't check whether data would be lost", e); return; }
  // of a dead node, the disks may still have it, and rebuilding is the way to get it back
  if (c.only && (on || !rebuild)) {
    await ask({ level: 'block', title: `Data would be lost without ${n}`, body: `${c.only === 1 ? '1 placement group has' : `${c.only} placement groups have`} no other complete copy that can be used. ${on ? 'Wait until Ceph has finished copying. If that changes nothing, add disks to other nodes, or move the data off Ceph.' : `The data may still be on the disks of ${n}. Rebuild it with those disks instead of removing it.`}` });
    return;
  }
  const facts: Fact[] = [
    ...(f.ceph?.no ? [{ t: `${f.ceph.no}` }] : [{ k: 'w' as const, t: 'Ceph may still be looking for a place. Wait some minutes before you go on this way' }]),
    ...(c.only ? [{ k: 'b' as const, t: `Some of Ceph's data can't be used now, and its only copy may be on the disks of ${n}. If they are erased, it is lost` }] : []),
    ...(c.pause ? [{ k: 'b' as const, t: `Guests on Ceph freeze: without ${n}, some data has fewer copies than its pool asks for. Shut them down first` }] : []),
    { k: 'b', t: rebuild ? (c.only ? `Until ${n} is back, Ceph has a copy less. If another disk or node fails then, guests can freeze and data can be lost` : `Ceph has a copy less until ${n} is back and its disks are filled again. If another disk or node fails before that, guests can freeze and data can be lost`) : 'Ceph stays short of copies until you add disks to other nodes. If another disk or node fails, guests can freeze and data can be lost' },
    ...(rebuild ? !c.only ? [] : [{ k: 'w' as const, t: `Don't erase the disks of ${osdList(f)} during the installation. Ceph uses them again as they are` }] : [{ k: 'b' as const, t: `Removed for good: ${osdList(f)}` }]),
  ];
  if (!rebuild || !c.only) { dropOwn(f, true, facts); return; }
  if (!(await ask({ level: 'typed', danger: true, name: n, ok: 'Go on with a copy less', title: `Rebuild ${n} while Ceph has a copy less?`, facts, body: 'Every other copy stays where it is. Ceph waits for the disks and copies nothing meanwhile.' }))) return;
  try { await keepDisks(f); } catch (e) { await fail('Nothing was changed', e); }
  changed();
}
export async function keepDisks(f: Facts) { await cephDo(f, { what: 'hold' }); await mark(await need(through(f.node, f.here)), f.node, 'short'); }

/** Take the node's OSDs off Ceph while it is on: out, stopped, removed. Ceph has to say that nothing is lost, before and after they stop. Returns what is worth knowing. */
export async function dropThem(f: Facts, short: boolean, wipe: boolean, say: (t: string) => void): Promise<string[]> {
  const n = f.node, ids = f.osds.map((x) => x.id), notes: string[] = [];
  say('Asking Ceph…');
  const lost = async () => { const c = await cephDo(f, { what: 'check' }); return c.only ? `Data would be lost: ${c.only} placement groups have no other complete copy.` : ''; };
  const c = await readCeph(), mine = (c?.osds ?? []).filter((o) => ids.includes(o.id));
  if (c?.state !== 'ok' || c.unread.includes('OSDs')) throw new Error("Ceph doesn't answer now. Nothing was removed.");
  if (short) { const no = await lost(); if (no) throw new Error(`${no} Nothing was removed.`); }
  else for (const o of mine) {
    const s = await safety(c.via, 'osd', String(o.id), 'destroy');
    if (!s?.safe) throw new Error(`Ceph doesn't confirm yet that it can do without ${o.name}.${s?.status ? ` ${s.status}` : ''} Nothing was removed.`);
  }
  for (const o of mine) if (o.isIn) await write('POST', `/nodes/${n}/ceph/osd/${o.id}/out`);
  say('Stopping them…');
  for (const o of mine) if (o.up) await finished(() => power(n, 'stop', o.name), n);
  let up = mine.length; // a list that could not be read says nothing about them
  for (let i = 0; i < 30 && up; i++) { const now = await readCeph(); if (now?.state === 'ok' && !now.unread.includes('OSDs')) up = now.osds.filter((x) => ids.includes(x.id) && x.up).length; if (up) await new Promise((r) => setTimeout(r, 2000)); }
  if (up) throw new Error('Not all of them stopped. None was removed; try again.');
  // once more, now that they are off
  if (short) { const no = await lost(); if (no) throw new Error(`${no} None was removed. Start them again on the Ceph page of ${n}.`); }
  for (const o of mine) { say(`Removing ${o.name}…`); 
    try { await finished(() => write<string>('DELETE', `/nodes/${n}/ceph/osd/${o.id}${wipe ? '?cleanup=1' : ''}`), n); } catch (e) { const t = await goneAnyway(o.id, plain(e)); if (!t) throw e; notes.push(t); }
  }
  return notes;
}

/** Remove the node's OSDs from Ceph. `short`: there is no other place for their data, and the person accepted that. */
export function dropOwn(f: Facts, short = false, facts: Fact[] = []) {
  const n = f.node, on = isOn(f), ids = f.osds.map((x) => x.id), names = osdList(f), notes: string[] = [], choose = short && f.mode === 'rebuild';
  openForm({
    title: choose ? `Rebuild ${n} while Ceph has a copy less?` : `Remove the OSDs of ${n}`, ok: (v) => (v.keep ? 'Keep the disks' : choose ? 'Remove its OSDs' : 'Remove'), long: true, danger: () => true,
    intro: choose ? undefined : short ? names : `${names}. Ceph has every copy on the other nodes, and is asked again before anything is removed.`,
    warn: (v) => [...(choose && !v.keep ? [`Removed now: ${names}. After the installation, the disks become new OSDs, and Ceph fills them from the other nodes`] : []), ...facts.map((x) => x.t), v.keep ? `Don't erase the disks of ${names} during the installation` : on ? 'What is on these disks can\'t be used again afterwards.' : `The disks themselves are not erased. They have to be wiped before Ceph or a new installation can use them.`].join('. '),
    fields: [
      ...(on ? [{ k: 'wipe', label: 'Wipe the disks, so that they can be used again', type: 'check' as const, def: '1', wide: true, show: (v: Record<string, string>) => !v.keep }] : []),
      ...(choose ? [{ k: 'keep', label: 'Keep the disks as they are', type: 'check' as const, def: '', more: true, wide: true, help: 'For a lot of data or a slow network: Ceph then only copies what changed meanwhile. You must not erase these disks. If they are detached for the installation, the same ones have to be attached again before Ceph is set up' }] : []),
      { k: 'typed', label: `Type ${n} to confirm`, req: true, wide: true, check: (x: string) => (x.trim() === n ? undefined : 'That is not its name.') },
    ],
    submit: async (v, ctx) => {
      if (v.keep) { await keepDisks(f); return; }
      if (!on) { await cephDo(f, { what: 'drop', ids, short: short ? 1 : 0 }); return; }
      notes.push(...await dropThem(f, short, !!v.wipe, ctx.say));
    },
    done: () => { changed(); if (notes.length) void ask({ level: 'block', title: `The OSDs of ${n} are removed`, facts: warns(notes) }); },
  });
}

/** After it joined again: the form that every Ceph page has. */
export async function addDisk(f: Facts) {
  const c = await readCeph();
  if (c?.state !== 'ok') { await ask({ level: 'block', title: "Can't add a disk", body: "Ceph doesn't answer now." }); return; }
  await addOsd(c, f.node);
}
const lessFacts = (f: Facts): Fact[] => [
  { k: 'b', t: f.ceph?.short ? `Ceph is short of copies and stays so without these disks. If another disk or node fails, guests can freeze and data can be lost` : `Ceph has less space, and fewer nodes to rebuild copies on. If another node fails, copies may stay missing until it is repaired` },
  ...(f.osds.some((o) => !o.up) ? [{ k: 'b' as const, t: `Removed for good, unless that loses data: ${f.osds.filter((o) => !o.up).map((o) => `osd.${o.id}`).join(', ')}` }] : []),
  { t: `You can add the disks later, on the Ceph page of ${f.node}` },
];
export async function skipOsds(f: Facts) {
  const ids = downOsds(f);
  if (!(await ask({ level: 'typed', danger: true, name: f.node, ok: 'Go on without them', title: `Leave Ceph without the disks of ${f.node}?`, facts: lessFacts(f), body: 'Ceph had these disks before, and they are expected back.' }))) return;
  try {
    if (ids.length) { await cephDo(f, { what: 'drop', ids, short: 1 }); await cephDo(f, { what: 'release' }).catch(() => {}); }
    await mark(await need(through(f.node, f.here)), f.node, 'osds');
  } catch (e) { await fail('They were not left out', e); }
  changed();
}

async function clearThem(f: Facts, mine: Svc[]) {
  if (!isOn(f)) await agentDo(await need(through(f.node, f.here)), 'node_ceph', { node: f.node, what: 'clear' }, 90);
  else for (const s of mine) {
    const st = await waitTask(f.node, await write<string>('DELETE', `/nodes/${f.node}/ceph/${s.kind}/${encodeURIComponent(s.name)}`), 300);
    if (!/^(OK|WARNINGS)/.test(st)) throw new Error(`${KIND[s.kind]} ${s.name}: ${st}`);
  }
}
/** The same without a question, for a rebuild that was confirmed. Refuses what the question would refuse. */
export async function dropServices(f: Facts) {
  const c = await readCeph();
  if (!c || c.state !== 'ok' || c.unread.length) throw new Error("Ceph doesn't answer completely, so it isn't clear what depends on its services. Nothing was removed.");
  const mine = c.svcs.filter((s) => s.host === f.node);
  for (const s of mine) { const L = losingService(s, c.svcs, 'destroy', c.fs.length); if (L.block) throw new Error(`${KIND[s.kind]} ${s.name}: ${L.block}`); }
  await clearThem(f, mine);
}

/** Monitors, managers and metadata servers of the node. */
export async function removeServices(f: Facts) {
  const title = `Can't remove the Ceph services of ${f.node}`;
  const c = await readCeph();
  if (!c || c.state !== 'ok' || c.unread.length) { await ask({ level: 'block', title, body: "Ceph doesn't answer completely, so it isn't clear what depends on them." }); return; }
  const mine = c.svcs.filter((s) => s.host === f.node), facts: Fact[] = [];
  for (const s of mine) {
    const L = losingService(s, c.svcs, 'destroy', c.fs.length);
    // the monitor of a node that is off doesn't count any more, whatever is left
    if (L.block) { await ask({ level: 'block', title, body: `${KIND[s.kind]} ${s.name}: ${L.block}` }); return; }
    facts.push({ t: `${KIND[s.kind]} ${s.name}` }, ...L.facts);
  }
  if (!mine.length) return;
  if (!(await ask({ level: 'typed', danger: true, name: f.node, ok: 'Remove', title: `Remove the Ceph services of ${f.node}?`, facts, body: f.mode === 'rebuild' ? 'No guest data is on them. They are added again after the new installation.' : 'No guest data is on them.' }))) return;
  try {
    await clearThem(f, mine);
  } catch (e) { await fail('Not all of them were removed', e); }
  changed();
}

// ---- off, out, in

export async function shutDown(f: Facts) {
  const n = f.node, on = guests().filter((g) => g.node === n && ['on', 'paused'].includes(powerState(g))), isHa = (g: Res) => f.ha.includes((g.type === 'qemu' ? 'vm:' : 'ct:') + g.vmid), name = (g: Res) => g.name ?? String(g.vmid);
  const policy = await shutdownPolicy();
  const spec = nodeDialog('shutdown', n, { guests: on.filter((g) => !isHa(g)).map(name), haGuests: on.filter(isHa).map(name), policy, osds: f.osds.map((o) => o.id), nodesOnline: f.members.filter((m) => m.online).length, nodesTotal: f.members.length, local: f.here === n });
  const tight = noneToSpare(f);
  if (tight) spec.facts = [...(spec.facts ?? []), { k: 'b', t: tight }];
  if (!(await ask(spec))) return;
  try {
    await write('POST', `/nodes/${n}/status`, { command: 'shutdown' });
  } catch (e) { await fail(`${n} wasn't shut down`, e); }
}

export async function remove(f: Facts): Promise<boolean> {
  if (!(await ask(removeDialog(f)))) return false;
  try { await write('DELETE', `/cluster/config/nodes/${encodeURIComponent(f.node)}`); } catch (e) { await fail(`${f.node} wasn't removed`, e); return false; }
  changed();
  return true;
}

export function letJoin(f: Facts, ips: Record<string, string>) {
  const n = f.node, s = f.saved;
  openForm({
    title: `Let ${n} join again`, ok: 'Connect', long: true,
    intro: `Another node signs in to the new installation, checks it, and has it join. You see the machine's key first, and are asked before anything changes.`,
    fields: [
      { k: 'address', label: 'Its address now', req: true, def: f.run?.ip ?? s?.ip ?? ips[n] ?? '', check: addressBad },
      { k: 'password', label: 'Its root password', type: 'password', req: true, help: 'The one set during the new installation. It is used once and not kept' },
      ...(s?.files.network?.length ? [{ k: 'net', label: 'Put its network settings back if the cluster needs them', type: 'check' as const, def: f.run?.clean ? '' : '1', wide: true, help: `Only when it lacks the address it had in the cluster (${Object.values(s.links).join(', ')}). They are undone by themselves if the node can't be reached with them` }] : []),
    ],
    submit: async (v, ctx) => {
      const via = await need(through(n, f.here)), address = v.address.trim();
      ctx.say('Looking for it…');
      const h = await agentDo<{ key: string; fingerprint: string }>(via, 'host_look', { address }, 40);
      if (!(await ask({ level: 'quick', title: `Is this ${n}?`, ok: `Let ${n} join`, pre: h.fingerprint, body: `The machine at ${address} shows this key. To be sure, compare it with what this says on its own screen: ssh-keygen -lf /etc/ssh/ssh_host_${h.key.startsWith('ssh-ed25519') ? 'ed25519' : h.key.startsWith('ssh-rsa') ? 'rsa' : 'ecdsa'}_key.pub`,
        facts: [{ t: `${n} takes over the cluster's users, storage list and firewall rules` }, { t: 'If the keys differ, another machine answers at this address and would get the password' }] }))) throw new Error('Nothing was changed.');
      ctx.say('Joining…');
      const { upid } = await agentDo<{ upid: string }>(via, 'host_join', { node: n, address, key: h.key, password: v.password, net: v.net ? 1 : 0 }, 60);
      return { node: via, upid };
    },
    // nothing runs on it yet, whatever the page read before
    done: () => { changed(); if (!BY_HAND) updateIt({ ...f, osds: [], guests: [] }); },
  });
}

/** Ask every node that stays for its newest package lists. */
export async function lookForUpdates(f: Facts) {
  const bad: string[] = [];
  await Promise.all(f.members.filter((m) => m.online && m.name !== f.node).map(async (m) => {
    try { const st = await waitTask(m.name, await write<string>('POST', `/nodes/${m.name}/apt/update`), 600); if (!taskOk(st)) bad.push(`${m.name}: ${st}`); } catch (e) { bad.push(`${m.name}: ${plain(e)}`); }
  }));
  changed();
  if (bad.length) await ask({ level: 'block', title: "Couldn't check every node for updates", facts: warns(bad) });
}

/** Whether a person has installed all updates: what is missing, or '' and it is noted. Its own package sources come back first. */
export async function lookUpdated(f: Facts): Promise<string> {
  const n = f.node, old = olderThan(f);
  await agentDo(n, 'node_update', { sources: 1 }, 60);
  return stillToUpdate(n, await agentDo<UpdateLook>(n, 'node_update', { check: 1, look: old ? 1 : 0 }, 400), old);
}
/** The page notes that it joined when it looks next, which can be after this. */
async function noteJoined(n: string) {
  const via = await need(through(n));
  if (!(await agentDo<SavedAll>(via, 'node_saved', {}, 30)).runs[n]?.done.joined) await mark(via, n, 'joined');
}
/** A shell with the command typed in, after its own package sources are back. */
export async function updateShell(n: string) {
  try { await noteJoined(n); await need(n); await agentDo(n, 'node_update', { sources: 1 }, 60); } catch (e) { await fail("Its package sources weren't put back", e); return; }
  openConsole({ kind: 'shell', node: n, run: UPDATE_COMMAND });
}
/** The page with every step: look whether it is updated, and restart it if that is needed. */
export function isUpdated(f: Facts) {
  const n = f.node, busy = f.osds.some((o) => o.up) || f.guests.some((g) => g.status === 'running');
  openForm({
    title: `Is ${n} updated?`, ok: 'Check it', long: true,
    intro: `Easyvisor looks whether anything is still waiting on ${n}. To install the updates, run this in its shell: ${UPDATE_COMMAND}`,
    fields: [{ k: 'restart', label: 'Restart it afterwards if the updates need that', type: 'check', def: busy ? '' : '1', wide: true, help: busy ? 'Guests or OSDs run on it already. Without this, the page offers the restart afterwards' : 'No guests run on it yet' }],
    submit: async (v) => {
      await noteJoined(n); await need(n);
      const no = await lookUpdated(f);
      if (no) throw new Error(no);
      const r = (await agentDo<SavedAll>(await need(through(n)), 'node_saved', {}, 30)).runs[n];
      if (v.restart === '1' && r?.update?.restart) await reboot(n);
    },
    done: () => changed(),
  });
}

/** Right after joining: its own package sources, then all updates, then a restart if they need one. */
export function updateIt(f: Pick<Facts, 'node' | 'saved' | 'run' | 'osds' | 'guests'>, then: () => void = () => {}) {
  let restartAfter = false;
  const n = f.node, own = !f.run?.clean && !!f.saved?.files.apt?.length, busy = f.osds.some((o) => o.up) || f.guests.some((g) => g.status === 'running');
  openForm({
    title: `Update ${n}`, ok: 'Update', long: true,
    intro: `Installs all updates, so that ${n} has the versions of Proxmox and Ceph's programs that its package sources offer. ${own ? 'Its own package sources are put back first.' : 'It uses the package sources that it has now. Without a subscription, set them up on its Repositories page first.'}`,
    fields: [{ k: 'restart', label: 'Restart it afterwards if the updates need that', type: 'check', def: busy ? '' : '1', wide: true, help: busy ? 'Guests or OSDs run on it already. Without this, the page offers the restart afterwards' : 'No guests run on it yet' }],
    submit: async (v) => { restartAfter = v.restart === '1';
      await noteJoined(n);
      await need(n); return { node: n, upid: (await agentDo<{ upid: string }>(n, 'node_update', {}, 40)).upid }; },
    wait: async (node, upid) => {
      const st = await waitTask(node, upid, 6 * 3600, 2);
      changed();
      if (!taskOk(st) || !restartAfter) return st;
      const via = await need(through(n)), r = (await agentDo<SavedAll>(via, 'node_saved', {}, 30)).runs[n];
      if (r?.update?.restart) await reboot(n);
      return st;
    },
    done: () => { changed(); then(); },
  });
}
export async function noUpdate(f: Facts) {
  if (!(await ask({ level: 'quick', title: `Go on without updating ${f.node}?`, ok: 'Go on', body: 'Its settings, Ceph and guests come back on the version of the installer. Guests may not be able to move to it from newer nodes while they run.' }))) return;
  try { await mark(await need(through(f.node, f.here)), f.node, 'noupdate'); } catch (e) { await fail('Nothing was changed', e); }
  changed();
}

/** Asked on the node itself, before anything is put back. What the page knew about its OSDs can be old, or empty because Ceph didn't answer. */
export async function haveDisks(f: Facts, hint = '') {
  const c = await readCeph();
  if (c?.state !== 'ok' || c.unread.includes('OSDs')) {
    if (c?.state === 'none' && !f.ceph && !f.run?.ceph?.osds.length && !f.saved?.ceph?.osds.length) return; // it never had any
    throw new Error("Ceph doesn't answer now, so it isn't clear which disks it still waits for. Nothing was changed.");
  }
  const want = c.osds.filter((o) => o.host === f.node && !o.up).map((o) => o.id);
  if (!want.length) return;
  const no = missingDisks(f.node, want, (await agentDo<{ osds: number[] }>(f.node, 'node_ceph', { node: f.node, what: 'disks' }, 40)).osds);
  if (no) throw new Error(no + hint);
}

/** An older version is no reason to refuse, but some guests won't move to it while they run. */
export async function bringBack(f: Facts, list: Res[]) {
  const old = olderThan(f);
  if (old && !(await ask({ level: 'quick', title: `Move guests to ${f.node} before it is updated?`, ok: 'Go on', body: `It has ${old.mine}, and the other nodes have ${old.others}. Moving a running guest to an older version can fail. Update ${f.node} first.` }))) return;
  openMigrate(list);
}

export function putBack(f: Facts) {
  const n = f.node, g = savedGroups(f.saved!);
  openForm({
    title: `Put the settings of ${n} back`, ok: 'Put them back', long: true,
    intro: 'Replaced files are kept on the node, under /var/lib/easyvisor. Doing this twice does no harm.',
    fields: [{ k: 'groups', label: 'Settings', type: 'multi', req: true, options: g.map((x): Opt => [x.key, `${x.label} (${x.note})`]), def: g.map((x) => x.key).join(','), help: 'On another machine than before, leave out the kernel options and check the system settings' }],
    submit: async (v) => { await need(n); if (list(v.groups).includes('ceph')) await haveDisks(f, ' Attach it, or leave out Ceph for now. If it was erased, remove the OSD in the next step.'); return { node: n, upid: (await agentDo<{ upid: string }>(n, 'node_put', { groups: list(v.groups) }, 60)).upid }; },
    // the page lists what had a problem, so a task that failed in part is no reason to stay here
    wait: async (node, upid) => { const st = await waitTask(node, upid, 6 * 3600, 2); changed(); return /had a problem/.test(st) ? 'OK' : st; },
  });
}

/** What a clean rebuild offers: the parts of Ceph the node had. */
export function setUpCeph(f: Facts) {
  const n = f.node, had = f.run?.ceph, osds = downOsds(f).map((x) => `osd.${x}`).join(', '), has = (k: string, x: string) => f.svcs.some((s) => s.kind === k && s.name === x);
  const parts: Opt[] = [...(had?.services ?? []).filter(([k, x]) => !has(k, x)).map(([k, x]): Opt => [`${k}.${x}`, `${KIND[k]} ${x}`])];
  openForm({
    title: `Set up Ceph on ${n}`, ok: 'Set up', long: true,
    intro: osds ? `Installs the version of Ceph that the other nodes have. These start again from their disks: ${osds}.` : 'Installs the version of Ceph that the other nodes have. Its disks are added in the next step.',
    fields: parts.length ? [{ k: 'pick', label: 'What it had', type: 'multi', options: parts, def: parts.map((x) => x[0]).join(',') }] : [],
    submit: async (v) => { await need(n); await haveDisks(f); return { node: n, upid: (await agentDo<{ upid: string }>(n, 'node_put', { groups: ['ceph'], pick: list(v.pick ?? '') }, 60)).upid }; },
    wait: async (node, upid) => { const st = await waitTask(node, upid, 6 * 3600, 2); changed(); return /had a problem/.test(st) ? 'OK' : st; },
  });
}

/** One question, one thing to do with Ceph on another node, one failure message. */
async function cephStep(f: Facts, q: Parameters<typeof ask>[0], params: Row, failed: string, then?: 'ceph') {
  if (!(await ask(q))) return;
  try {
    const via = await need(through(f.node, f.here));
    await agentDo(via, 'node_ceph', { node: f.node, ...params }, 120);
    if (then) await mark(via, f.node, then);
  } catch (e) { await fail(failed, e); }
  changed();
}
const erased = 'The disks themselves are not erased. To use them for something else, wipe them on the Disks page of the node';
export const leaveCeph = (f: Facts) => cephStep(f, { level: 'typed', danger: true, name: f.node, ok: 'Leave Ceph off', title: `Leave Ceph off ${f.node}?`, body: 'Ceph forgets this node. You can add it to Ceph again later, as a new one.',
  facts: [...(f.run?.ceph?.osds.length || f.osds.length ? lessFacts(f) : []), ...(f.osds.length ? [{ t: erased }] : []), { t: 'Its entry in the CRUSH map is removed' }] }, { what: 'leave', short: 1 }, 'Ceph still has parts of it', 'ceph');
export function dropOsds(f: Facts) {
  const ids = downOsds(f), names = ids.map((x) => `osd.${x}`).join(', ');
  return cephStep(f, { level: 'typed', danger: true, name: f.node, ok: 'Remove', title: `Remove ${names} from Ceph?`, body: 'For disks that were erased or replaced. It is refused when that would lose data. Add the disks again afterwards, as new OSDs.', facts: [{ t: erased }] }, { what: 'drop', ids, short: 1 }, 'They were not removed');
}

/** Its monitor runs, but was never let in. */
export const countMonitor = (f: Facts) => cephStep(f, { level: 'quick', ok: 'Let Ceph count it', title: `Let Ceph count the monitor on ${f.node}?`, body: `It runs, but isn't in Ceph's list of monitors. This adds it there, as "ceph mon add" does.` }, { what: 'count' }, "The monitor still doesn't count");

export async function restart(f: Facts) {
  const n = f.node, facts: Fact[] = [{ k: 'w', t: 'Guests that run on it stop' }];
  if (f.ceph) {
    // Ceph can have begun to copy since the page was read
    const c = await readCeph();
    if (!c || c.unread.includes('OSDs') || c.osds.some((o) => o.host === n && o.up)) {
      const pause = await cephDo(f, { what: 'check' }).then((x) => Number(x.pause) || 0, () => null);
      facts.push(...restartFacts(n, { ok: c?.state === 'ok' && c.pgs.known, short: c ? c.pgs.short + c.pgs.lost : 0, moving: c?.pgs.moving ?? 0 }, pause));
    }
  }
  if (!(await ask({ level: 'typed', danger: true, name: n, title: `Restart ${n}?`, ok: 'Restart node', body: 'So that it uses the updates and settings that were installed.', facts }))) return;
  try { await reboot(n); } catch (e) { await fail(`${n} wasn't restarted`, e); }
}

/** The rebuild is over: nothing is under way any more, and Ceph no longer waits for the node. What was saved stays. */
export async function finish(f: Facts): Promise<boolean> {
  try {
    const via = await need(through(f.node, f.here));
    if (f.run?.done.short) await agentDo(via, 'node_ceph', { node: f.node, what: 'release' }, 40);
    await mark(via, f.node, 'forget');
    return true;
  } catch (e) { await fail("Couldn't finish", e); return false; }
}

/** After a node is gone for good. */
export async function cleanUp(f: Facts): Promise<boolean> {
  if (inCluster(f)) return false;
  const n = f.node, m = mentions(f), old = f.left ?? [], ha = f.ha.filter((s) => old.some((g) => s === (g.type === 'lxc' ? 'ct:' : 'vm:') + g.vmid));
  const facts: Fact[] = [
    ...m.rules.map((r): Fact => ({ t: `HA rule ${r.rule} no longer names it` })), ...m.stores.map((s): Fact => ({ t: `Storage ${s.storage} is no longer offered on it` })), ...m.repl.map((r): Fact => ({ t: `Replication ${r.id} to it is deleted` })),
    ...(f.ceph?.host ? [{ t: 'Its entry in the CRUSH map of Ceph is removed' }] : []),
    ...(f.svcs.length ? [{ t: `Ceph forgets its ${f.svcs.map((s) => KIND[s.kind]).join(', ')}` }] : []),
    ...(f.osds.length ? [{ k: 'b' as const, t: `${f.osds.map((o) => `osd.${o.id}`).join(', ')} is deleted from Ceph, if Ceph has the data elsewhere. The disks can't be used again as they are` }] : []),
    ...(old.length ? [{ k: 'b' as const, t: `Deleted from the cluster: ${old.map((g) => g.name || g.vmid).join(', ')}. One node keeps a copy of their settings in /var/lib/easyvisor` }] : []),
    { t: 'Its folder in the cluster, its keys and its saved settings are deleted' },
  ];
  if (!(await ask({ level: 'typed', danger: true, name: n, ok: 'Clean up', title: `Clean up after ${n}?`, facts, body: "This can't be undone." }))) return false;
  try {
    const via = await need(through(n, f.here));
    // also when nothing shows: Proxmox leaves the node's empty entry in the CRUSH map
    if (f.ceph) await agentDo(via, 'node_ceph', { node: n, what: 'clear', osds: 1 }, 120);
    for (const r of m.rules) await write('PUT', `/cluster/ha/rules/${encodeURIComponent(r.rule)}`, { type: r.type ?? 'node-affinity', nodes: without(r.nodes, n) });
    for (const s of m.stores) await write('PUT', `/storage/${encodeURIComponent(s.storage)}`, { nodes: without(s.nodes, n) });
    // forced: Proxmox can't delete the copies on a node that is gone
    for (const r of m.repl) await write('DELETE', `/cluster/replication/${encodeURIComponent(r.id)}?force=1`);
    for (const s of ha) await write('DELETE', `/cluster/ha/resources/${encodeURIComponent(s)}`);
    await agentDo(via, 'node_clear', { node: n, saved: 1, guests: old.map((g) => g.vmid) }, 60);
    changed();
    return true;
  } catch (e) { await fail('Not everything was cleaned up', e); changed(); return false; }
}
