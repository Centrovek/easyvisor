// Removing a node for good, and rebuilding one after its system was installed
// again: what is in the way, which step comes next and
// what to say before it. Pure, so it can be tested; the talking is in
// lib/rebuild.svelte.ts and the work on the nodes in agent/easyvisor-agent.
import type { Btn, Cell, Step } from '../app/tiles/types';
import type { DialogSpec, Fact } from './confirm.svelte';
import type { Kind, Svc } from './cephrules';
import { KIND } from './cephrules';
import { size } from './format';
import type { Plan } from './rebuildplan';

export type G = { vmid: number; type: string; name?: string; status?: string };
export type Group = 'names' | 'system' | 'kernel' | 'apt' | 'users' | 'own' | 'big' | 'disks' | 'ceph' | 'network';
/** What the agent says about a node's saved settings. */
export type Saved = {
  node: string; at: number; pve?: string; ip?: string; links: Record<string, string>; extra: string[]; /** Folders packed onto a storage; `node`: of that node, when the storage is its own. */ big?: { path: string; store: string; node?: string; file: string; at: number; bytes?: number }[]; left: string[]; files: Partial<Record<Group, string[]>>; packages: number; users: string[]; kernel: string[];
  pools: { name: string }[]; disks: { name: string; size?: number; model?: string; serial?: string; system: number; holds: string[] }[]; subscribed?: number;
  ceph?: { osds: number[]; version?: string; services: [Kind, string][] } | null; /** What Proxmox's installer asks for. Not from agents before 0.7.3. */ install?: { prefix?: number; gateway?: string; dns?: string; domain?: string };
  guests: (G & { /** storages with its disks that a new installation erases */ lost: string[] })[]; lost: string[];
};
export type Run = { node: string; started: number; ip?: string; links: Record<string, string>; guests: G[]; /** Nothing of the old settings comes back. */ clean?: number; /** What Ceph ran there when it began. */ ceph?: { osds: number[]; services: [Kind, string][] } | null; /** `short`: its OSDs stay on their disks, because the others can't take the data. `osds`: goes on without giving Ceph its disks again. */ done: Partial<Record<'removed' | 'joined' | 'settings' | 'guests' | 'ceph' | 'osds' | 'short' | 'update' | 'noupdate', number>>; /** How updating it after joining went. */ update?: { at: number; /** A person installed them. */ hand?: number; packages?: number; restart?: number; problem?: string }; problems?: string[]; after?: ('restart' | 'network')[]; /** How it goes by itself. */ plan?: Plan };
export type SavedAll = { now: number; saved: Record<string, Saved>; runs: Record<string, Run>; /** Folders of nodes that are out of the cluster, and the guests in them. */ left: Record<string, G[]> };

export type Facts = {
  node: string; mode: 'rebuild' | 'remove';
  /** The node this page comes from. */ here?: string;
  /** Everything in the cluster's settings, on or off. */ members: { name: string; online: boolean }[]; quorate: boolean; qdevice?: boolean;
  guests: G[]; ha: string[]; /** Of those, the ones that HA brings to other nodes when this one shuts down. Not with the "freeze" policy. */ haMoves: string[]; rules: { rule: string; type?: string; nodes?: string }[]; repl: { id: string; target?: string }[]; stores: { storage: string; nodes?: string }[]; jobs: { id: string; node?: string }[];
  svcs: Svc[]; osds: { id: number; up: boolean; isIn: boolean }[];
  /** Not set when the cluster has no Ceph. `short`: placement groups without all their copies, or that can't be used. `moving`: being copied. `host`: the node is in the CRUSH map.
   *  `no`: why the others can't take over its data, or ''. `held`: settings that keep Ceph from copying. `full`: disks too full to copy to. `installed`: the node has Ceph's programs. */
  ceph?: { ok: boolean; short: number; moving: number; host: boolean; no: string; held: string[]; full: boolean; installed: boolean; /** Placement groups that can't be used now. */ lost?: number; /** Only because Ceph sorts them out, and not for long yet. */ brief?: boolean;
    /** The copies its pools keep, the bytes one full copy takes, and how much each node can hold. `byHost`: every copy is on another node. */ room?: { copies: number; per: number; byHost: boolean; hosts: { name: string; size: number; up: boolean }[] } };
  /** Ceph's services and disks on every node. */ cephAll?: { mons: { host: string; up: boolean }[]; osds: { host: string; up: boolean }[] };
  /** HA was turned off for the whole cluster. */ haOff?: boolean; /** The cluster's name. */ cluster?: string;
  /** What couldn't be read, so that "none" isn't taken for granted. */ unread: string[]; /** Some of that is about Ceph. */ cephMute?: boolean; /** Other nodes in maintenance mode, such as while they are updated: their guests are leaving, and they may restart any moment. */ maint?: string[];
  saved?: Saved; run?: Run; /** Guests in the folder of a node that is out. */ left?: G[]; /** The agent answered, so `saved`, `run` and `left` mean something. */ agent: boolean;
  /** Per node that is on: its versions, and how many updates wait there (null: not known). */ vers: Record<string, { pve: string; ceph: string; waiting: number | null }>;
  /** Seconds the node has been up. */ uptime?: number; now: number;
  /** Someone pressed Restart, and it isn't back yet. */ restarting?: boolean;
};

export const inCluster = (f: Facts) => f.members.some((m) => m.name === f.node);
export const isOn = (f: Facts) => !!f.members.find((m) => m.name === f.node)?.online;
const named = (gs: G[]) => gs.map((g) => g.name || String(g.vmid)).join(', ');
const sid = (g: G) => (g.type === 'lxc' ? 'ct:' : 'vm:') + g.vmid;
const listed = (s: string | undefined, n: string) => String(s ?? '').split(',').some((x) => x.split(':')[0] === n);

/** The guests of a node, by what a new installation does to them. */
export function guestFate(f: Facts): { lost: G[]; kept: G[]; unknown: G[]; /** HA brings them elsewhere. */ moved: G[] } {
  const lost: G[] = [], kept: G[] = [], unknown: G[] = [], moved: G[] = [];
  for (const g of f.guests) {
    const s = f.saved?.guests.find((x) => x.vmid === g.vmid);
    (!s ? unknown : s.lost.length ? lost : f.haMoves.includes(sid(g)) ? moved : kept).push(g);
  }
  return { lost, kept, unknown, moved };
}
/** What was saved is from before this rebuild began. A minute is let through, because the nodes' clocks differ. */
export const oldSave = (f: Facts) => !!f.saved && !!f.run && f.saved.at < f.run.started - 60;

/** What in the cluster's settings names the node, and whether it can be cleaned up without asking what should come instead. */
export function mentions(f: Facts): { rules: Facts['rules']; stores: Facts['stores']; repl: Facts['repl']; byHand: string[] } {
  const n = f.node, only = (s?: string) => !String(s ?? '').split(',').some((x) => x && x.split(':')[0] !== n);
  const rules = f.rules.filter((r) => listed(r.nodes, n)), stores = f.stores.filter((s) => listed(s.nodes, n));
  return {
    rules: rules.filter((r) => !only(r.nodes)), stores: stores.filter((s) => !only(s.nodes)), repl: f.repl.filter((r) => r.target === n),
    byHand: [...rules.filter((r) => only(r.nodes)).map((r) => `HA rule ${r.rule} names only ${n}`), ...stores.filter((s) => only(s.nodes)).map((s) => `Storage ${s.storage} is only for ${n}`), ...f.jobs.filter((j) => j.node === n).map((j) => `Backup job ${j.id} only runs on ${n}`)],
  };
}
/** The same list without the node. */
export const without = (nodes: string | undefined, n: string) => String(nodes ?? '').split(',').filter((x) => x && x.split(':')[0] !== n).join(',');

/** Nodes that stay when it is gone, and how many of them quorum needs. */
export function quorumAfter(f: Facts): { left: number; online: number; need: number } {
  const rest = f.members.filter((m) => m.name !== f.node);
  return { left: rest.length, online: rest.filter((m) => m.online).length, need: Math.floor(rest.length / 2) + 1 };
}

const osdNames = (ids: number[]) => ids.map((x) => `osd.${x}`).join(', ');
/** Its OSDs stay on their disks through the rebuild, because the person accepted one copy less. */
export const stays = (f: Facts) => f.mode === 'rebuild' && !!f.run?.done.short;
/**
 * How far moving its data to the other nodes is.
 * `none`: it has no OSDs. `todo`: not begun. `moving`: under way. `stuck`: not all of it can move. `done`: the OSDs can go.
 */
export function emptying(f: Facts): { state: 'none' | 'todo' | 'moving' | 'stuck' | 'done' | 'silent'; why: string } {
  const c = f.ceph;
  if (!f.osds.length) return { state: 'none', why: '' };
  if (!c?.ok) return { state: 'silent', why: "Ceph doesn't answer, so it isn't clear where its data is" };
  if (f.osds.some((x) => x.isIn)) return c.no ? { state: 'stuck', why: c.no } : { state: 'todo', why: '' };
  if (c.moving && !c.full && !c.held.length) return { state: 'moving', why: '' };
  if (!c.moving && !c.short) return { state: 'done', why: '' };
  return { state: 'stuck', why: c.held.length ? `Ceph copies nothing while ${c.held.join(', ')} is on. Turn it off under Ceph, Settings` : c.full ? 'The disks of the other nodes are too full' : c.no || 'Ceph found no place for some of it, or is still looking' };
}

/** Why it can't be taken out of the cluster now, or ''. */
export function removeBlock(f: Facts): string {
  const n = f.node;
  if (f.here === n) return `This page comes from ${n}. Open Easyvisor on another node.`;
  if (f.members.length < 2) return 'There is no other node.';
  if (isOn(f)) return `${n} is still on. Shut it down first.`;
  if (!f.quorate) return f.members.length === 2 ? `The node that is left has no majority, so nothing can be changed. Run "pvecm expected 1" in a shell on it, then try again.` : 'Too few nodes are online to change anything.';
  if (f.svcs.length) return `Ceph still counts on its ${f.svcs.map((s) => KIND[s.kind]).join(', ')}. Remove its Ceph services first.`;
  if (f.osds.length && !stays(f)) return `Its OSDs are still part of Ceph (${osdNames(f.osds.map((x) => x.id))}). Let other nodes take over their data first.`;
  if (f.unread.length) return `Couldn't read ${f.unread.join(', ')}, so it isn't clear what depends on ${n}.`;
  return '';
}

/** While it is away, not one of the others can be spared. '' when one can, or when a QDevice votes too. */
export function noneToSpare(f: Facts): string {
  const q = quorumAfter(f), rest = f.members.filter((m) => m.name !== f.node && m.online).map((m) => m.name).join(', ');
  if (f.mode !== 'rebuild' || f.qdevice || q.left < 2 || q.online !== q.need) return '';
  return `Until ${f.node} is back, no other node may go off (${rest}). If one does, nothing can be changed, the nodes that are left restart if HA runs guests on them, and guests on Ceph can freeze. Install ${f.node} right away, and don't leave it off overnight`;
}

/** The question before the node is taken out. */
export function removeDialog(f: Facts): DialogSpec {
  const n = f.node, why = removeBlock(f);
  if (why) return { level: 'block', title: `Can't remove ${n} yet`, body: why };
  const facts: Fact[] = [], q = quorumAfter(f), clean = f.mode === 'rebuild' && !!f.run?.clean, fate = f.mode === 'remove' || clean ? { lost: [], kept: [], unknown: [], moved: [] } : guestFate(f);
  if (f.mode === 'remove' && f.guests.length) facts.push({ k: 'b', t: `These guests are still on it and are gone with it: ${named(f.guests)}. If their disks are shared, let another node take them first` });
  if (clean && f.guests.length) facts.push({ k: 'b', t: `These guests are still on it: ${named(f.guests)}. Their settings stay, but not the disks that you erase` });
  if (fate.lost.length) facts.push({ k: 'b', t: `These guests have disks that the new installation erases: ${named(fate.lost)}` });
  if (fate.unknown.length) facts.push({ k: 'b', t: `It isn't known whether these guests keep their disks: ${named(fate.unknown)}` });
  if (fate.kept.length) facts.push({ t: `These guests stay off until ${n} is back: ${named(fate.kept)}` });
  if (fate.moved.length) facts.push({ k: 'w', t: `HA hasn't started these on another node yet: ${named(fate.moved)}. Wait until it has` });
  if (f.mode === 'rebuild' && !clean && oldSave(f)) facts.push({ k: 'w', t: 'Its settings were saved before this rebuild began. Later changes are lost' });
  if (f.mode === 'rebuild' && !clean && f.agent && !f.saved) facts.push({ k: 'w', t: 'Its settings were never saved, so they have to be set up by hand afterwards' });
  const onIt = f.ha.filter((s) => f.guests.some((g) => sid(g) === s));
  if (onIt.length) facts.push({ k: 'w', t: `HA looks after ${onIt.join(', ')} there` });
  if (f.osds.length) facts.push({ k: 'b', t: `The OSDs stay on their disks (${osdNames(f.osds.map((x) => x.id))}). Don't erase those: until ${n} is back, Ceph has a copy less` });
  else if (f.mode === 'rebuild' && f.ceph?.short) facts.push({ k: 'w', t: `Ceph has a copy less until ${n} is back and its disks are filled again` });
  const tight = noneToSpare(f);
  if (tight) facts.push({ k: 'w', t: tight });
  else if (!f.qdevice && q.left === 2) facts.push({ k: 'w', t: 'Two nodes are left. Both must be on to make changes, unless you add a QDevice' });
  else if (q.left === 1) facts.push({ k: 'w', t: 'Only one node is left' });
  else facts.push({ t: `${q.left} nodes are left, and ${q.need} of them must be on` });
  facts.push({ k: 'w', t: `Don't turn ${n} on again before it is reinstalled. The old system still believes that it is in the cluster and can disturb it` });
  return { level: 'typed', danger: true, name: n, ok: 'Remove from the cluster', title: `Remove ${n} from the cluster?`, facts,
    body: f.mode === 'rebuild' ? `The cluster forgets ${n}, so that it can join again after the new installation.` : `The cluster forgets ${n} for good. To use the machine again, install it again.` };
}

export const GROUPS: [Group, string][] = [['names', 'Hosts, DNS and time zone'], ['system', 'System settings'], ['kernel', 'Kernel options'], ['apt', 'Package sources and packages'], ['users', 'Linux users'], ['own', 'Your own files'], ['disks', 'Pools and mounts'], ['big', 'Folders on a storage'], ['ceph', 'Ceph'], ['network', 'Network']];

/** What was saved per group, in words. Groups with nothing in them are left out. */
export function savedGroups(s: Saved): { key: Group; label: string; note: string }[] {
  const files = (g: Group) => { const n = s.files[g]?.length ?? 0; return n ? (n === 1 ? '1 file' : `${n} files`) : ''; };
  const note: Record<Group, string> = {
    names: files('names'), system: files('system'), kernel: s.kernel.join(' '), own: files('own'), big: (s.big ?? []).map((b) => b.path).join(', '), network: s.files.network?.length ? 'waits until you press Apply on its Network page' : '',
    apt: s.files.apt?.length || s.packages ? 'installs the packages that are missing' : '', users: s.users.join(', '),
    disks: [...s.pools.map((p) => p.name), files('disks')].filter(Boolean).join(', '),
    ceph: s.ceph ? [...s.ceph.services.map(([k]) => KIND[k])].join(', ') || 'only the programs' : '',
  };
  return GROUPS.filter(([k]) => note[k]).map(([key, label]) => ({ key, label, note: note[key] }));
}

/** Guests that were on the node when this began and are on another one now. */
export const toBringBack = <T extends G & { node?: string }>(f: Facts, all: T[]) => (f.run?.guests ?? []).flatMap((x) => all.find((g) => g.vmid === x.vmid && g.type === x.type && g.node !== f.node) ?? []);

/** OSDs of the node that Ceph still lists and that don't run. */
export const downOsds = (f: Facts) => f.osds.filter((x) => !x.up).map((x) => x.id);

export type Do = Record<'shell' | 'save' | 'move' | 'take' | 'services' | 'off' | 'remove' | 'join' | 'put' | 'restart' | 'network' | 'back' | 'finish' | 'clean' | 'ceph' | 'leave' | 'absorb' | 'undo' | 'short' | 'osds' | 'add' | 'skip' | 'drop' | 'cephpage' | 'updates' | 'look' | 'update' | 'noupdate' | 'repos' | 'count', () => void>;
const disk = (d: Saved['disks'][number]) => `${d.name} (${[d.size ? size(d.size) : '', d.model, d.serial].filter(Boolean).join(', ')})`;

/** The whole way as steps. `back`: how many guests are still elsewhere. `no`: why nothing can be pressed. */
export function rebuildSteps(f: Facts, d: Do, o: { no: string; back: number; date: (t: number) => string }): Step[] {
  const n = f.node, on = isOn(f), member = inCluster(f), run = f.run, again = f.mode === 'rebuild' && !!run?.done.removed && member, out = !member;
  const btn = (label: string, run: () => void, no = '', main = false): Btn => ({ label, run, no: o.no || no, look: main ? 'main' : undefined });
  const past = out || again, stale = !past && oldSave(f), steps: Step[] = [];
  const clean = f.mode === 'rebuild' && !!run?.clean;

  // Without the agent, "nothing was saved" and "nothing was begun" would be guesses. Someone could erase a disk to keep.
  if (f.mode === 'rebuild' && !f.agent) return [{ key: 'unknown', title: 'Read how far it is', state: 'now', text: "What was saved and how far this rebuild is can't be read until Easyvisor's agent runs on a node that is on.",
    lines: on ? [] : [{ text: "Don't install anything yet. Which disk to use and which to keep shows here once the agent runs", tone: 'bad' }], buttons: [] }];

  if (f.mode === 'rebuild') {
    const t = upToDate(f), fine = !t.length && !past;
    steps.push({ key: 'current', title: 'Check that Proxmox and Ceph are up to date', state: past ? 'skip' : fine ? 'done' : 'now',
      text: past ? undefined : fine ? `The other nodes have the same versions (${versions(f.vers[f.members.find((m) => m.name !== n && f.vers[m.name])?.name ?? ''])}), and no updates are waiting` : `Update the other nodes first. ${n} gets the newest version after its installation, and guests can't always move from a newer node to an older one.`,
      lines: past ? [] : t.map((text): Cell => ({ text, tone: 'warn' })), buttons: past ? [] : [btn('Check now', d.look), ...(fine ? [] : [btn('Open the updates', d.updates)])] });
  }
  if (f.mode === 'rebuild' && !clean) {
    const s = f.saved;
    steps.push({ key: 'save', title: 'Save its settings', state: s && !(stale && on) ? 'done' : past ? 'skip' : on ? 'now' : 'skip',
      text: s ? (stale ? (on ? `Last saved ${o.date(s.at)}, before this rebuild began. Save again, or later changes are lost` : `Saved ${o.date(s.at)}, before this rebuild began. Later changes aren't in it`) : `Saved ${o.date(s.at)}`) : on && !past ? 'Network, package sources, users, schedules and more. The other nodes keep them.' : 'Nothing was saved before it went off. You can still rebuild it, but have to set it up by hand.',
      lines: (s?.left ?? []).map((t): Cell => ({ text: t, tone: 'warn' })),
      buttons: on && !past ? [btn(s ? 'Save again…' : 'Save its settings…', d.save, '', !s || stale)] : [] });
  }

  // ---- empty it
  const fate = guestFate(f);
  const ready = f.mode === 'remove' || clean || !!f.saved && !stale || past || !on;
  const data = emptying(f), kept = stays(f) && f.osds.length > 0;
  const empty = past || (!f.osds.length || kept) && (f.mode === 'remove' || clean ? !f.guests.length && !f.svcs.length : !fate.lost.length && !fate.unknown.length && !f.svcs.length) && !f.unread.length;
  const lines: Cell[] = [], buttons: Btn[] = [];
  if (!past) {
    const bad = (text: string): Cell => ({ text, tone: 'bad' }), warn = (text: string): Cell => ({ text, tone: 'warn' });
    if ((f.mode === 'remove' || clean) && f.guests.length) lines.push(bad(`Still on it: ${named(f.guests)}`));
    if (f.mode === 'rebuild' && !clean) {
      if (fate.lost.length) lines.push(bad(`On the disk that is erased: ${named(fate.lost)}. Move them, or back them up`));
      if (fate.unknown.length) lines.push(warn(`Still on it: ${named(fate.unknown)}`));
      if (fate.moved.length) lines.push(`HA brings these to other nodes when it shuts down: ${named(fate.moved)}`);
      if (fate.kept.length) lines.push(`Can stay, because their disks aren't on the system disk: ${named(fate.kept)}. They are off until it is back`);
    }
    if (f.svcs.length) lines.push((on ? bad : warn)(`Ceph runs on it: ${f.svcs.map((s) => KIND[s.kind]).join(', ')}`));
    const osds = osdNames(f.osds.map((x) => x.id)), pgs = (k: number) => (k === 1 ? '1 placement group' : `${k} placement groups`);
    if (kept) lines.push(warn(`The OSDs stay on their disks (${osds}). Don't erase those. Ceph waits for them, with a copy less until ${n} is back`));
    else if (data.state === 'todo') lines.push(on ? bad(`Ceph's data on ${osds} has to move to the other nodes first`) : bad(`Ceph has to rebuild the copies of ${osds} on the other nodes first`));
    else if (data.state === 'moving') lines.push(warn(`Ceph is copying the data of ${osds}: ${pgs(f.ceph!.moving)} to go. This can take hours, and you can close this page`));
    else if (data.state === 'done') lines.push(`Ceph has every copy without ${osds}`);
    else if (data.state !== 'none') lines.push(bad(`${osds}: ${data.why}`));
    for (const u of f.unread) lines.push(warn(`Couldn't read ${u}`));
    if (!!f.cephMute) lines.push('After its services were removed, Ceph can take half a minute to answer completely');
    if (f.guests.length) buttons.push(on ? btn('Move guests away…', d.move, '', ready && !empty) : btn('Let another node take them…', d.take));
    if (data.state === 'todo') buttons.push(btn(on ? "Move Ceph's data to other nodes…" : 'Let Ceph rebuild its copies…', d.absorb));
    if (data.state === 'done') buttons.push(btn('Remove its OSDs…', d.osds, '', ready));
    if (data.state === 'stuck' && !kept && !f.ceph!.held.length) buttons.push(btn('Go on with a copy less…', d.short));
    if (kept || ['moving', 'stuck', 'done'].includes(data.state) && on && f.osds.some((x) => !x.isIn)) buttons.push(btn(kept ? "Don't keep them…" : 'Use its OSDs again…', d.undo));
    if (f.svcs.length) buttons.push(btn('Remove its Ceph services…', d.services));
  }
  steps.push({ key: 'empty', title: 'Empty it', state: past || empty ? (ready ? 'done' : 'wait') : ready ? 'now' : 'wait', text: !past && empty && !lines.length ? 'Nothing is left on it' : undefined, lines, buttons });

  // ---- off, and out
  steps.push({ key: 'off', title: 'Turn it off', state: past || !on ? 'done' : ready && empty ? 'now' : 'wait', buttons: !past && on ? [btn('Shut down…', d.off, f.here === n ? removeBlock(f) : f.osds.length && !kept ? 'Its OSDs are still part of Ceph. See the step before.' : !!f.cephMute ? "Ceph doesn't answer completely, so it isn't clear what this node does for it." : '', ready && empty)] : [] });
  const block = past ? '' : removeBlock(f);
  steps.push({ key: 'out', title: 'Remove it from the cluster', state: past ? 'done' : !on ? 'now' : 'wait', text: !past && !on && block ? block : undefined, time: run?.done.removed ? o.date(run.done.removed) : undefined, buttons: past ? [] : [btn('Remove…', d.remove, on ? block : '', !on && !block)] });

  if (f.mode === 'remove') {
    const left = mentions(f), more = [...left.byHand, ...(f.left?.length ? [`Guests that were on it: ${named(f.left)}. Their backups can be restored once this is cleaned up`] : [])];
    const names = [left.rules.length ? `HA rules ${left.rules.map((r) => r.rule).join(', ')}` : '', left.stores.length ? `storage ${left.stores.map((s) => s.storage).join(', ')}` : '', left.repl.length ? `replication ${left.repl.map((r) => r.id).join(', ')}` : ''].filter(Boolean);
    const rest = names.length || f.ceph?.host || f.osds.length || f.svcs.length || f.left !== undefined;
    steps.push({ key: 'clean', title: 'Clean up what is left of it', state: !out ? 'wait' : rest || more.length || !f.agent ? 'now' : 'done',
      text: out ? (names.length ? `Still named in: ${names.join('; ')}` : rest || !f.agent ? 'Its folder, its keys and its place in Ceph' : 'Nothing is left') : undefined, lines: out ? more.map((t): Cell => ({ text: t, tone: 'warn' })) : [],
      buttons: out && (rest || !f.agent) ? [btn('Clean up…', d.clean, '', true)] : [] });
    return steps;
  }

  // ---- installed again, by hand
  const s = f.saved, sheet: Cell[] = [];
  if (out) {
    const ip = run?.ip ?? s?.ip, sys = (s?.disks ?? []).filter((x) => x.system), rest = (s?.disks ?? []).filter((x) => !x.system && x.holds.length), forCeph = (x: Saved['disks'][number]) => x.holds.every((h) => h.startsWith('osd.')), keep = rest.filter((x) => f.osds.length || !forCeph(x));
    // The installer shows the size and the model, but not always the serial number.
    const i = s?.install, same = (a: Saved['disks'][number], b: Saved['disks'][number]) => a.size === b.size && (a.model ?? '') === (b.model ?? ''), twins = keep.filter((x) => sys.some((y) => same(x, y)));
    sheet.push([{ text: 'Name:' }, { text: i?.domain ? `${n}.${i.domain}` : n, strong: true }]);
    if (ip) sheet.push([{ text: 'Address:' }, { text: i?.prefix ? `${ip}/${i.prefix}` : ip, strong: true }]);
    if (i?.gateway) sheet.push([{ text: 'Gateway:' }, { text: i.gateway, strong: true }]);
    if (i?.dns) sheet.push([{ text: 'DNS server:' }, { text: i.dns, strong: true }]);
    if (s?.pve) sheet.push([{ text: 'Proxmox VE:' }, { text: s.pve.split('.').slice(0, 2).join('.'), strong: true }, { text: "An older one is updated after it has joined" }]);
    if (sys.length) sheet.push(`Install on ${sys.map(disk).join(', ')}`);
    for (const x of keep) sheet.push({ text: `Don't pick ${disk(x)}. It has ${x.holds.join(', ')}`, tone: 'bad' });
    if (clean && f.osds.length) sheet.push({ text: `Don't pick or erase the disks of ${osdNames(f.osds.map((x) => x.id))}. Ceph uses them again as they are`, tone: 'bad' });
    if (!f.osds.length) for (const x of rest.filter(forCeph)) sheet.push(`Leave ${disk(x)} for Ceph`);
    if (twins.length) sheet.push({ text: `The installer may show ${twins.map((x) => x.name).join(', ')} just like the system disk: same size, same model. Detach the disks to keep before you install, and attach them again before the node joins`, tone: 'warn' }, 'On a virtual machine, a detached disk stays in its hardware list as an unused disk. Attach that one again. A new disk would be empty');
    if (s?.subscribed) sheet.push('It had a subscription. Its key has to be released in the Proxmox shop before it works on the new installation');
  }
  steps.push({ key: 'install', title: 'Install Proxmox again', state: again ? 'done' : out ? 'now' : 'wait', text: out ? 'You do this at the machine. Use these, and set any root password:' : undefined, lines: sheet });
  steps.push({ key: 'join', title: 'Let it join again', state: again ? 'done' : out ? 'now' : 'wait', text: out ? 'When the installation is done and the machine has started.' : undefined, time: again && run?.done.joined ? o.date(run.done.joined) : undefined, buttons: out ? [btn('Let it join…', d.join, '', true)] : [] });

  const put = run?.done.settings;
  // ---- the installer brings the version of its own day: update before anything else comes back
  const off = !on ? `${n} is offline.` : f.restarting ? `${n} is restarting.` : '';
  const up = run?.update, old = again ? olderThan(f) : null, reboot = !!up?.restart && !(f.uptime && f.now - f.uptime > up.at), skipped = !!run?.done.noupdate, updated = !!run?.done.update && !up?.problem;
  const current = again && (updated && !reboot || skipped || !!put);
  steps.push({ key: 'update', title: 'Update it', state: !again ? 'wait' : up?.problem && !BY_HAND ? 'bad' : updated ? (reboot || old ? 'now' : 'done') : skipped && !old ? 'skip' : put && !old ? 'skip' : 'now',
    text: !again ? undefined : reboot ? (f.restarting ? 'Restarting…' : 'The updates are installed. Restart it to use them') : updated && !old ? versions(f.vers[n]) : updated ? undefined : 'Right after joining, before its settings, Ceph and guests come back.',
    lines: again ? [...(BY_HAND && !updated && !put && !skipped ? [{ text: `Run this in its shell: ${UPDATE_COMMAND}` }] : []), ...(up?.problem && !BY_HAND ? [{ text: up.problem, tone: 'bad' as const }] : []), ...(old ? [{ text: `${n} has ${old.mine}, the others have ${old.others}. Moving a running guest to an older version can fail`, tone: 'warn' as const }] : [])] : [],
    buttons: !again ? [] : [...(reboot && !f.restarting ? [btn('Restart…', d.restart, off, true)] : []), ...(BY_HAND ? updated ? [] : [btn('It is updated…', d.update, off, !current), btn('Open its shell', d.shell, off)] : [btn(updated ? 'Update again…' : 'Update it…', d.update, off, !updated && !current)]), ...(up?.problem || BY_HAND && !updated && !put ? [btn('Open its repositories', d.repos)] : []), ...(!updated && !skipped && !put ? [btn('Go on without updating', d.noupdate)] : [])] });
  // ---- its disks for Ceph: expected, and only left out after a warning
  const gave = run?.ceph?.osds?.length || s?.ceph?.osds.length || 0, down = again ? downOsds(f) : [], running = f.osds.length - down.length, c = f.ceph;
  const disks = (before: boolean): { step: Step[]; open: string } => {
    if (!gave || !c) return { step: [], open: '' };
    const left = !!run?.done.ceph, skipped = left || !!run?.done.osds, full = running >= gave, ready = again && before;
    const open = !ready || full || skipped ? '' : `Give Ceph its disks again first, or go on without them.`;
    return { open, step: [{ key: 'osds', title: 'Give Ceph its disks again', state: !ready ? 'wait' : full ? 'done' : skipped ? 'skip' : 'now',
      text: !ready ? undefined : left ? 'Left off with the rest of Ceph' : `${running} of ${gave} ${gave === 1 ? 'OSD' : 'OSDs'}`,
      lines: open ? [...(c.installed ? [] : [`Ceph isn't installed on ${n}`]), ...(down.length ? [{ text: `Not running: ${osdNames(down)}. If their disks were erased, remove them and add the disks again`, tone: 'warn' as const }] : []), ...(c.installed && !down.length ? ['Each disk is erased and becomes a new OSD. Disks with old data on them have to be wiped first, on the Disks page'] : [])] : ready && full && c.ok && c.short ? ['Ceph is still copying data to its disks, and has a copy less until that is done'] : [],
      buttons: ready && !left ? [
        ...(c.installed ? [btn('Add a disk…', d.add, off, !!open && !down.length)] : clean || put ? [] : [btn('Set up Ceph…', d.ceph, off, true)]),
        ...(down.length ? [btn(`Remove ${osdNames(down)} from Ceph…`, d.drop)] : []), ...(open ? [btn('Go on without them…', d.skip, c.ok ? '' : "Ceph doesn't answer.")] : [])] : [] }] };
  };
  if (clean) {
    // ---- Ceph, which can be left off when it has every copy without this node
    const had = !!run?.ceph || f.osds.length > 0 || !!f.ceph?.host, set = !!run?.done.settings || !!run?.done.ceph, bad = [...problemsLeft(f), ...(run?.done.settings ? [monitorOut(f)].filter(Boolean) : [])];
    if (c) {
      steps.push({ key: 'ceph', title: 'Set up Ceph on it again', state: !again || !current && !set ? 'wait' : bad.length ? 'bad' : set ? 'done' : had ? 'now' : 'skip',
        text: !again ? undefined : set ? (run?.done.settings ? undefined : 'Left off. Ceph has forgotten the node') : !had ? 'It had no part in Ceph before' : !c.ok ? "Ceph doesn't answer" : c.short ? `Ceph is degraded: ${c.short === 1 ? '1 placement group lacks a copy' : `${c.short} placement groups lack a copy`}. It needs this node` : 'Ceph has every copy without it',
        lines: again ? bad.map((t): Cell => ({ text: t, tone: 'warn' })) : [],
        buttons: !again ? [] : [
          ...(had && !run?.done.ceph ? [btn(run?.done.settings ? 'Set up more…' : 'Set up Ceph…', d.ceph, off, !set && current)] : []),
          ...(had && !set ? [btn('Leave Ceph off…', d.leave, c.ok ? '' : "Ceph doesn't answer.")] : []),
          ...(set && monStuck(f) ? [btn('Let Ceph count it…', d.count, off)] : []), ...(set || !had ? [btn('Open its Ceph page', d.cephpage)] : [])] });
    }
    const settled = again && current && (set || !had || !c), x = disks(set || !had);
    steps.push(...x.step);
    steps.push({ key: 'back', title: 'Bring its guests back', state: !settled ? 'wait' : o.back ? 'now' : 'done', text: settled ? (o.back ? (o.back === 1 ? '1 guest is on another node' : `${o.back} guests are on other nodes`) : 'All guests are where they were') : undefined,
      buttons: settled ? [...(o.back ? [btn('Bring them back…', d.back, off, !old)] : []), btn('Finish', d.finish, x.open, !o.back && !x.open)] : [], lines: settled && monitorOut(f) ? [{ text: monitorOut(f), tone: 'warn' }] : [] });
    return steps;
  }

  // ---- its settings and guests
  const bad = [...problemsLeft(f), ...(put ? [monitorOut(f)].filter(Boolean) : [])], can = !!s && savedGroups(s).length > 0;
  const restart = !!put && !!run?.after?.includes('restart') && !(f.uptime && f.now - f.uptime > put);
  steps.push({ key: 'put', title: 'Put its settings back', state: !again ? 'wait' : !can ? 'skip' : !current ? 'wait' : bad.length ? 'bad' : put ? 'done' : 'now',
    text: again && !can ? 'Nothing was saved, so set it up by hand' : restart ? (f.restarting ? 'Restarting…' : 'Restart it to use all of them') : undefined, lines: again ? bad.map((t): Cell => ({ text: t, tone: 'warn' })) : [],
    buttons: again && can ? [btn(put ? 'Put back more…' : 'Put its settings back…', d.put, off, !put && current), ...(run?.after?.includes('network') && put ? [btn('Look at the network changes', d.network)] : []), ...(put && monitorOut(f) ? [...(monStuck(f) ? [btn('Let Ceph count it…', d.count, off)] : []), btn('Open its Ceph page', d.cephpage)] : []), ...(restart && !f.restarting ? [btn('Restart…', d.restart, off)] : [])] : [] });
  const settled = again && current && (!!put || !can), x = disks(settled);
  steps.push(...x.step);
  steps.push({ key: 'back', title: 'Bring its guests back', state: !settled ? 'wait' : o.back ? 'now' : 'done', text: settled ? (o.back ? (o.back === 1 ? '1 guest is on another node' : `${o.back} guests are on other nodes`) : 'All guests are where they were') : undefined,
    buttons: settled ? [...(o.back ? [btn('Bring them back…', d.back, off, !old)] : []), btn('Finish', d.finish, x.open, !o.back && !x.open)] : [], lines: settled && monitorOut(f) ? [{ text: monitorOut(f), tone: 'warn' }] : [] });
  return steps;
}

/** One version as the longest of numbers: 9.10 is newer than 9.9. */
const newer = (a: string, b: string) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
const versions = (v?: { pve: string; ceph: string }) => (v ? [v.pve && `Proxmox VE ${v.pve}`, v.ceph && `Ceph ${v.ceph}`].filter(Boolean).join(', ') : '');
/** A person installs the updates of a node that just joined again, and the page checks it. The agent
 *  can do it (`node_update`), but refused twice, so this stays on for now. */
export const BY_HAND = true as boolean;
/** Not plain "upgrade": it leaves out updates that need a new package, such as a kernel. */
export const UPDATE_COMMAND = 'apt-get update && apt-get dist-upgrade';
export type UpdateLook = { waiting: number; half: number; restart: number };
/** What is still missing before a node counts as updated, or ''. */
export function stillToUpdate(node: string, r: UpdateLook, old: { mine: string; others: string } | null): string {
  if (r.half) return `Some packages on ${node} are only half installed. Run "dpkg --configure -a" in its shell first.`;
  if (r.waiting) return r.waiting === 1 ? `1 update is waiting on ${node}.` : `${r.waiting} updates are waiting on ${node}.`;
  return old ? `Nothing is waiting, but ${node} has ${old.mine} and the others have ${old.others}. Check its repositories.` : '';
}
/** What the node has older than the newest of the others, if anything. */
export function olderThan(f: Facts): { mine: string; others: string } | null {
  const me = f.vers[f.node], rest = Object.entries(f.vers).filter(([n]) => n !== f.node).map(([, v]) => v);
  if (!me) return null;
  const top = (k: 'pve' | 'ceph') => rest.map((v) => v[k]).reduce((a, b) => (newer(b, a) ? b : a), '');
  const old = (['pve', 'ceph'] as const).filter((k) => me[k] && newer(top(k), me[k]));
  const say = (v: { pve: string; ceph: string }) => versions({ pve: old.includes('pve') ? v.pve : '', ceph: old.includes('ceph') ? v.ceph : '' });
  return old.length ? { mine: say(me), others: say({ pve: top('pve'), ceph: top('ceph') }) } : null;
}
/** What isn't up to date on the nodes that stay, one line each. The node itself is installed again anyway. */
export function upToDate(f: Facts): string[] {
  const rest = f.members.filter((m) => m.online && m.name !== f.node).map((m) => [m.name, f.vers[m.name]] as const), out: string[] = [];
  for (const [k, name] of [['pve', 'Proxmox VE'], ['ceph', 'Ceph']] as const) {
    const have = rest.filter(([, v]) => v?.[k]);
    if (new Set(have.map(([, v]) => v[k])).size > 1) out.push(`${name} differs: ${have.map(([n, v]) => `${n} ${v[k]}`).join(', ')}`);
  }
  const wait = rest.filter(([, v]) => v?.waiting), dark = rest.filter(([, v]) => !v || !v.pve || v.waiting === null);
  if (wait.length) out.push(`Updates are waiting: ${wait.map(([n, v]) => `${n} (${v.waiting})`).join(', ')}`);
  if (dark.length) out.push(`Couldn't read the versions or updates of ${dark.map(([n]) => n).join(', ')}`);
  return out;
}

/** What went wrong when its settings came back, without what is settled since: an OSD that didn't start, and was started, removed or replaced later. */
export function problemsLeft(f: Facts): string[] {
  const all = f.run?.problems ?? [], down = downOsds(f);
  if (!f.ceph?.ok || !!f.cephMute) return all;
  const open = (ids: string) => (ids.match(/\d+/g) ?? []).some((x) => down.includes(+x));
  return all.flatMap((p) => {
    if (!p.startsWith('Ceph: ')) return [p];
    const left = p.slice(6).replace(/osd\.(\d+) isn't running(\. |$)/g, (m, id) => (open(id) ? m : '')).replace(/No disk in this node has ((?:osd\.\d+(?:, )?)+)\. Ceph still waits for it(\. |$)/g, (m, ids) => (open(ids) ? m : '')).replace(/The monitor (\S+) runs, but Ceph doesn't count it(\. |$)/g, '').replace(/\. $/, '');
    return left ? [`Ceph: ${left}`] : [];
  });
}

/** It has a monitor that Ceph doesn't count. Proxmox only calls one running that Ceph counts, so that says nothing. */
export const monStuck = (f: Facts) => !!f.ceph?.ok && f.svcs.some((s) => s.kind === 'mon' && !s.active);
/** Monitors the node had, or runs, that Ceph doesn't count: '' when all is well or it can't be told. A monitor can run without ever being let in. */
export function monitorOut(f: Facts): string {
  if (!f.ceph?.ok || !!f.cephMute || f.run?.done.ceph) return '';
  const had = !f.run?.clean && f.saved?.ceph?.services.some(([k]) => k === 'mon'), mine = f.svcs.filter((s) => s.kind === 'mon');
  if (mine.some((s) => !s.active)) return `Ceph doesn't count the monitor on ${f.node}, although it was added. The cluster has a monitor less than it seems`;
  return had && !mine.length ? `${f.node} had a Ceph monitor before, and has none now` : '';
}

/** Is a restart that was asked for still under way? The uptime tells when it is over: it is shorter than the time since then. After a quarter of an hour it counts as failed. */
export const restartUnderWay = (since: number | undefined, online: boolean, uptime = 0) => since !== undefined && since < 900 && !(online && uptime > 0 && uptime < since);
/** What restarting a node does to Ceph, when OSDs run on it. `pause`: placement groups that would have fewer copies than their pool asks for; null: not known. */
export function restartFacts(n: string, c: { ok: boolean; short: number; moving: number }, pause: number | null): { k?: 'w' | 'b'; t: string }[] {
  const out: { k?: 'w' | 'b'; t: string }[] = [];
  if (!c.ok) out.push({ k: 'b', t: "Ceph doesn't answer completely, so it isn't clear what the restart does to it" });
  else if (c.moving || c.short) out.push({ k: 'w', t: `Ceph is still copying data. Without ${n} it has fewer copies meanwhile, and goes on when ${n} is back. It is better to wait until it has finished` });
  if (pause) out.push({ k: 'b', t: `Guests on Ceph freeze until ${n} is back: some data has fewer copies than its pool asks for` });
  else if (pause === null && c.ok && (c.moving || c.short)) out.push({ k: 'w', t: "Couldn't check whether guests on Ceph would freeze meanwhile" });
  return out;
}

/** Before its former OSDs start: their disks have to be in it. `''` when they are. */
export const missingDisks = (n: string, want: number[], here: number[]) => {
  const gone = want.filter((x) => !here.includes(x));
  return gone.length ? `No disk in ${n} has ${osdNames(gone)}. Was it detached for the installation, and not attached again? On a virtual machine it is an unused disk in the hardware list; a new disk doesn't help. Nothing was changed, and Ceph still waits for it.` : '';
};

/** Extra paths to save, one per line; what is wrong with them. */
export const paths = (x: string) => x.split('\n').map((l) => l.trim()).filter(Boolean);
export const pathsBad = (x: string) => {
  const l = paths(x), bad = l.find((p) => !p.startsWith('/') || p.split('/').includes('..'));
  return bad ? `Not a full path: ${bad}` : l.length > 40 ? 'At most 40.' : l.some((p) => /^\/(proc|sys|dev|run|etc\/pve|var\/lib\/vz)(\/|$)/.test(p) || p === '/') ? "Folders of the system itself can't be saved this way." : undefined;
};
export const addressBad = (x: string) => (/^[A-Za-z0-9][A-Za-z0-9.:-]*$/.test(x.trim()) ? undefined : 'An address such as 10.0.0.10.');
