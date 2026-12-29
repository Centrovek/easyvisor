// Rebuilding a node with steps that run by themselves:
// what is done and what comes next, whether the cluster can lose the node, what
// the cluster status says, and which disks Ceph needs. Pure, so it can be
// tested; the work is in lib/rebuildrun.svelte.ts.
import type { Mark } from '../app/tiles/types';
import type { Svc } from './cephrules';
import { KIND } from './cephrules';
import type { Disk } from './diskrules';
import { osds as osdsOn, short, wipeBlock, type Stacks } from './diskrules';
import { size } from './format';
import { BY_HAND, downOsds, inCluster, isOn, monitorOut, olderThan, savedGroups, stays, upToDate, type Facts, type G } from './rebuildrules';

export type TakeStep = 'save' | 'disks' | 'guests' | 'osds' | 'services' | 'health' | 'ha' | 'out' | 'vote';
export type BackStep = 'unvote' | 'join' | 'update' | 'settings' | 'disk' | 'arm' | 'undisks' | 'back';
export type StepKey = TakeStep | BackStep;
export type MovedDisk = { vmid: number; type: string; disk: string; from: string; to: string; name: string; size?: number; /** where it is now */ at?: 'to' | 'from' };
/** How a rebuild goes, kept by the cluster so that any browser can go on with it. Never a password. */
export type Plan = {
  /** Its steps go on by themselves. */ on?: number; /** The browser that works through it, and when it last said so. */ by?: string; at?: number;
  /** Someone confirmed taking the node out, by the node's clock. */ go?: number;
  step?: StepKey; since?: number; took?: Partial<Record<StepKey, number>>; /** Done, for steps that the cluster's state doesn't show. */ did?: Partial<Record<StepKey, number>>;
  /** Why it stands still. `ask`: a person has to choose, which isn't a failure. */ stop?: { step: StepKey; why: string; ask?: 'disk' | 'password' | 'update' } | null;
  skip?: StepKey[]; /** Guests that couldn't be moved and keep their disks. They are off meanwhile. */ stay?: number[];
  extra?: string[]; big?: { path: string; store: string; node?: string }[]; /** Settings that don't come back. */ leave?: string[];
  ha?: number; vote?: { address: string; key: string; set?: number } | null; disks?: MovedDisk[];
  /** The nodes there were when help with a temporary one was opened. */ nodes?: string[];
  /** The answer to "Which disk is for Ceph?". */ disk?: { dev: string; erase?: number } | null;
  /** "It is installed" was pressed. */ installed?: number; was?: { pve: string; ceph: string };
};

export const and = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`);
export const others = (f: Facts) => f.members.filter((m) => m.name !== f.node).map((m) => m.name);
const osdNames = (f: Facts) => and(f.osds.map((x) => `osd.${x.id}`));
export const gaveOsds = (f: Facts) => f.run?.ceph?.osds?.length || f.saved?.ceph?.osds.length || 0;
const isMoved = (f: Facts, id: number) => (f.run?.plan?.stay ?? []).includes(id);
/** Guests that still have to leave the node. */
export const toMove = (f: Facts): G[] => f.guests.filter((g) => !isMoved(f, g.vmid));

/** Is this step over? Read from the cluster where it shows there, so that it is right whoever did it. */
export function isDone(f: Facts, p: Plan, k: StepKey): boolean {
  if (p.skip?.includes(k)) return true;
  const run = f.run, up = run?.update;
  switch (k) {
    case 'save': return !isOn(f) || (!!f.saved && f.saved.at >= (p.go ?? 0) - 60 && (p.big ?? []).every((b) => f.saved!.big?.some((x) => x.path === b.path && x.at >= (p.go ?? 0) - 60)));
    case 'disks': return (p.disks ?? []).every((d) => d.at === 'to');
    case 'guests': return !toMove(f).length;
    case 'osds': return !f.osds.length || stays(f);
    case 'services': return !f.svcs.length;
    case 'health': case 'ha': case 'arm': return !!p.did?.[k];
    case 'out': return !!run?.done.removed || !inCluster(f);
    case 'vote': return !!p.vote?.set;
    case 'unvote': return !p.vote?.set;
    case 'join': return inCluster(f) && isOn(f) && !!run?.done.joined;
    case 'update': return !!run?.done.noupdate || (!!run?.done.update && !up?.problem && !(up?.restart && !(f.uptime && f.now - f.uptime > up.at)));
    case 'settings': return !!run?.done.settings && !(run.after?.includes('restart') && !(f.uptime && f.now - f.uptime > run.done.settings));
    case 'disk': return !!run?.done.osds || !!run?.done.ceph || f.osds.length - downOsds(f).length >= gaveOsds(f);
    case 'undisks': return (p.disks ?? []).every((d) => !d.at || d.at === 'from');
    case 'back': return !!p.did?.back;
  }
}
/** The steps of the first and the last part, in their order. Those that have nothing to do for this node are left out. */
export function stepsOf(f: Facts, p: Plan, part: 'take' | 'back'): StepKey[] {
  const clean = !!f.run?.clean, had = (k: StepKey) => p.took?.[k] !== undefined || p.step === k;
  if (part === 'take') {
    const want: [StepKey, boolean][] = [['save', !clean], ['disks', !!p.disks?.length], ['guests', !!f.guests.length || !!f.run?.guests.length], ['osds', !!f.osds.length || gaveOsds(f) > 0], ['services', !!f.svcs.length || !!f.run?.ceph?.services?.length || !!f.saved?.ceph?.services.length], ['health', true], ['ha', !!p.ha], ['out', true], ['vote', !!p.vote]];
    return want.filter(([k, yes]) => yes || had(k)).map(([k]) => k);
  }
  const want: [StepKey, boolean][] = [['unvote', !!p.vote?.set], ['join', true], ['update', true], ['settings', clean ? !!f.run?.ceph && !f.run.done.ceph : !!f.saved && savedGroups(f.saved).length > 0], ['disk', gaveOsds(f) > 0 && !f.run?.done.ceph], ['arm', !!p.ha && !!p.did?.ha], ['undisks', !!p.disks?.some((d) => d.at)], ['back', !!f.run?.guests.length]];
  return want.filter(([k, yes]) => yes || had(k)).map(([k]) => k);
}
/** What to do next, or null when this part is over. Bringing it back begins with the password, so not by itself. */
export function nextStep(f: Facts, p: Plan): StepKey | null {
  const out = isDone(f, p, 'out');
  if (!out) return p.go ? stepsOf(f, p, 'take').find((k) => !isDone(f, p, k)) ?? null : null;
  // connecting the vote belongs to the first part, and is pointless once the node is back
  if (!f.run?.done.joined && !p.installed && p.vote && !p.vote.set && !p.skip?.includes('vote')) return 'vote';
  if (!p.installed && !f.run?.done.joined) return null;
  return stepsOf(f, p, 'back').find((k) => !isDone(f, p, k)) ?? null;
}

/** Easyvisor's web server. Its services come back with the settings, but are nothing without it. */
export const WEB_DIR = '/opt/easyvisor';
export type Screen = 'begin' | 'updates' | 'hand' | 'taking' | 'install' | 'join' | 'bringing' | 'question' | 'done';
/** Which page fits how far it is. `hand`: a node that is off has to be taken out by hand, because nothing can be moved off it. */
export function screenOf(f: Facts): Screen {
  const p = f.run?.plan ?? {}, out = isDone(f, p, 'out');
  if (!out) return p.go ? 'taking' : !isOn(f) && f.run ? 'hand' : 'begin';
  if (p.vote && !p.vote.set && !p.installed && !f.run?.done.joined && !p.skip?.includes('vote') && p.go) return 'taking';
  if (!f.run?.done.joined) {
    if (!p.installed) return 'install';
    // the password is asked for again, also when something went wrong
    return p.on || p.stop?.step === 'unvote' ? 'bringing' : 'join';
  }
  if (p.stop?.ask === 'disk') return 'question';
  if (p.stop?.ask === 'update' && nextStep(f, { ...p, installed: 1 }) === 'update') return 'updates';
  return nextStep(f, { ...p, installed: 1 }) ? 'bringing' : 'done';
}

/** The words for a step before, while and after it runs. */
export function titleOf(f: Facts, p: Plan, k: StepKey, when: 'wait' | 'run' | 'ok'): string {
  const n = f.node, t = (a: string, b: string, c: string) => (when === 'wait' ? a : when === 'run' ? b : c), had = gaveOsds(f), osd = osdNames(f) || (had === 1 ? 'its OSD' : 'its OSDs');
  const guests = f.run?.guests.length ?? 0, one = guests === 1, moved = p.disks?.length ?? 0;
  switch (k) {
    case 'save': return t('Save its settings', 'Saving its settings', 'Saved its settings');
    case 'disks': return moved === 1 ? t("Move a guest's disk off of Ceph", "Moving a guest's disk off of Ceph", "Moved a guest's disk off of Ceph") : t(`Move ${moved} disks of guests off of Ceph`, `Moving ${moved} disks of guests off of Ceph`, `Moved ${moved} disks of guests off of Ceph`);
    case 'guests': return t(`Move guests off of ${n}`, `Moving guests off of ${n}`, `Moved guests off of ${n}`);
    case 'osds': return stays(f) ? t(`Keep ${osd} as it is`, `Keeping ${osd} as it is`, `Kept ${osd} as it is`) : had > 1 || f.osds.length > 1 ? t(`Remove ${osd} and wipe the disks`, `Removing ${osd}`, `Removed ${osd}`) : t(`Remove ${osd} and wipe its disk`, `Removing ${osd}`, `Removed ${osd}`);
    case 'services': { const s = servicesText(f); return t(`Remove its ${s}`, `Removing its ${s}`, `Removed its ${s}`); }
    case 'health': return t("Check the cluster's health again", "Checking the cluster's health again", "Checked the cluster's health again");
    case 'ha': return t('Turn HA off', 'Turning HA off', 'Turned HA off');
    case 'out': return t('Shut it down and take it out of the cluster', 'Shutting it down and taking it out of the cluster', 'Shut it down and took it out of the cluster');
    case 'vote': return t(`Connect ${p.vote?.address} as a voter`, `Connecting ${p.vote?.address} as a voter`, `Connected ${p.vote?.address} as a voter`);
    case 'unvote': return t(`Disconnect ${p.vote?.address}, which voted meanwhile`, `Disconnecting ${p.vote?.address}, which voted meanwhile`, `Disconnected ${p.vote?.address}`);
    case 'join': return t('Join the cluster', 'Joining the cluster', 'Joined the cluster');
    case 'update': return t(BY_HAND ? 'Install all updates by hand' : 'Install all updates, and restart if they need it', BY_HAND ? 'Looking for updates' : 'Updating', !p.skip?.includes('update') && !f.run?.done.noupdate ? versionsOf(f) : f.vers[n]?.pve && !olderThan(f) ? 'Has the same versions as the other nodes' : 'Left as it was installed, without updates');
    case 'settings': return f.run?.clean ? t('Set up Ceph on it again', 'Setting up Ceph on it again', 'Set up Ceph on it again') : t('Put its settings back', 'Putting its settings back', 'Settings are back');
    case 'disk': return f.run?.done.osds ? 'Went on without a Ceph disk' : had === 1 ? t('Add its Ceph disk', 'Adding its Ceph disk', 'Its Ceph disk is back') : t(`Add its ${had} Ceph disks`, `Adding its ${had} Ceph disks`, 'Its Ceph disks are back');
    case 'arm': return t('Turn HA on again', 'Turning HA on again', 'Turned HA on again');
    case 'undisks': return moved === 1 ? t("Move the guest's disk back to Ceph", "Moving the guest's disk back to Ceph", "The guest's disk is on Ceph again") : t(`Move ${moved} disks back to Ceph`, `Moving ${moved} disks back to Ceph`, `${moved} disks are on Ceph again`);
    case 'back': return one ? t('Move its guest back', 'Moving its guest back', '1 guest is back') : t('Move its guests back', 'Moving its guests back', `${guests} guests are back`);
  }
}
const versionsOf = (f: Facts) => {
  const p = f.run?.plan, now = f.vers[f.node]?.pve;
  return p?.was?.pve && now && p.was.pve !== now ? `Updated from ${p.was.pve} to ${now}` : now ? `Up to date, with Proxmox VE ${now}` : 'Updated';
};
function servicesText(f: Facts): string {
  const kinds = [...new Set([...f.svcs.map((s) => s.kind), ...(f.run?.ceph?.services ?? []).map(([k]) => k), ...(f.saved?.ceph?.services ?? []).map(([k]) => k)])];
  return kinds.length ? `Ceph ${and(['mon', 'mgr', 'mds'].filter((k) => kinds.includes(k as Svc['kind'])).map((k) => KIND[k as Svc['kind']]))}` : 'Ceph services';
}
/** A second line for a step that is still to come. */
function noteOf(f: Facts, p: Plan, k: StepKey): string | undefined {
  const c = f.ceph, disks = f.saved?.disks.filter((d) => !d.system && d.holds.some((h) => h.startsWith('osd.'))) ?? [];
  switch (k) {
    case 'save': return p.big?.length ? `And ${and(p.big.map((b) => b.path))}` : undefined;
    case 'guests': return 'They come back at the end';
    case 'osds': return stays(f) ? "Its disks aren't erased" : c?.no === '' ? 'Ceph copies its data to the other nodes first. This can take hours' : 'Ceph has a copy less until the new disk is filled again';
    case 'health': case 'out': return k === 'out' ? 'It is not shut down when something is wrong' : undefined;
    case 'ha': return 'It is turned on again when the node is back';
    case 'settings': return f.run?.clean ? undefined : 'The list on the right';
    case 'disk': return disks.length === 1 && disks[0].size ? `It had ${disks[0].name}, ${size(disks[0].size)}. Ceph fills the disk from the other nodes` : 'Ceph fills it from the other nodes';
  }
}

/** Seconds in words. */
export const lasted = (s: number) => (s < 1.5 ? '1 second' : s < 60 ? `${Math.round(s)} seconds` : s < 5400 ? (Math.round(s / 60) === 1 ? '1 minute' : `${Math.round(s / 60)} minutes`) : `${Math.round(s / 3600)} hours`);
/** The steps as lines with a mark. `say`: what the running one says. */
export function stepMarks(f: Facts, p: Plan, part: 'take' | 'back', say = '', before = false): Mark[] {
  let first = true;
  return stepsOf(f, p, part).map((k): Mark => {
    const done = !before && isDone(f, p, k), stop = !done && p.stop?.step === k, now = !done && first && !before;
    if (!done) first = false;
    if (done) return { k: 'ok', text: titleOf(f, p, k, 'ok'), note: k === 'settings' && f.run?.problems?.length ? 'With a problem, which is listed at the end' : undefined, right: p.took?.[k] ? lasted(p.took[k]!) : undefined };
    if (stop) return { k: p.stop!.ask ? 'warn' : 'bad', text: titleOf(f, p, k, 'wait'), note: p.stop!.why };
    if (now && p.on) return { k: 'run', text: titleOf(f, p, k, 'run'), note: say || undefined };
    return { k: 'wait', text: titleOf(f, p, k, 'wait'), note: noteOf(f, p, k) };
  });
}
/** Before anything has begun: the same steps, with the two checks in front. */
export function planMarks(f: Facts, p: Plan = {}): Mark[] {
  const rest = others(f);
  return [
    { k: 'wait', text: 'Check that Proxmox, Ceph and the Easyvisor agent are the latest versions', note: `Updates ${and(rest)} first if they aren't. Allow about 10 minutes for each node` },
    { k: 'wait', text: "Check the cluster's health", note: 'On the next page, with ways to lower the risk' },
    ...stepMarks(f, p, 'take', '', true).filter((_, i) => stepsOf(f, p, 'take')[i] !== 'health').map((m) => (m.text === titleOf(f, p, 'out', 'wait') ? { ...m, text: 'Check the health again, shut it down and take it out of the cluster' } : m)),
  ];
}

// ---- how the cluster is

export type Sight = {
  /** Nodes that are on, of all there should be. `off`: their names. `out`: the one that is being rebuilt. */ on: number; total: number; off: string[]; out?: string;
  quorate: boolean; /** Nodes that may go off before the majority is lost. */ spare: number; /** Nodes in maintenance mode, which may restart any moment. */ maint: string[]; /** What was read isn't recent. */ old?: boolean; /** Something couldn't be read. */ part?: boolean;
  ceph?: { ok: boolean; copies: number; have: number; lost: number; /** Nothing is lost: Ceph sorts itself out, which mostly takes seconds. */ brief?: boolean; moving: number; short: number; /** Would be lost with the node. */ gone?: number };
  ha?: { used: boolean; off?: boolean };
};
export type Status = { tone: 'ok' | 'warn' | 'bad' | 'none'; word: string; head: string; text: string; marks: Mark[] };
/** `fresh`: it was read just now. */
export function sightOf(f: Facts, fresh = true): Sight {
  const gone = !!f.run && !inCluster(f), on = f.members.filter((m) => m.online), votes = f.members.length + (f.qdevice ? 1 : 0), need = Math.floor(votes / 2) + 1, c = f.ceph;
  const hosts = c?.room?.hosts.filter((h) => h.up).length, copies = c?.room?.copies ?? 3;
  return {
    on: on.length, total: f.members.length + (gone ? 1 : 0), off: f.members.filter((m) => !m.online && m.name !== f.node).map((m) => m.name), out: gone || (f.run && !isOn(f)) ? f.node : undefined, quorate: f.quorate, spare: on.length + (f.qdevice ? 1 : 0) - need,
    ceph: c && { ok: c.ok, copies, have: c.short ? Math.min(copies - 1, hosts ?? copies - 1) : copies, lost: c.lost ?? 0, brief: !!c.brief, moving: c.moving, short: c.short },
    ha: { used: f.ha.length > 0, off: f.haOff }, maint: (f.maint ?? []).filter((n) => on.some((m) => m.name === n)), old: !fresh, part: f.unread.length > 0,
  };
}
/** The same cluster once the node is out. `gone`: placement groups with their only complete copy there. */
export function sightWithout(f: Facts, p: Plan, fresh = true, gone = 0): Sight {
  const s = sightOf(f, fresh), left = f.members.filter((m) => m.name !== f.node), on = left.filter((m) => m.online).length, votes = left.length + (p.vote ? 1 : 0), need = Math.floor(votes / 2) + 1;
  const hosts = f.ceph?.room?.hosts.filter((h) => h.up && h.name !== f.node).length ?? 0, less = !!s.ceph && f.osds.length > 0 && hosts < s.ceph.copies;
  return { ...s, on, total: left.length + 1, out: f.node, spare: on + (p.vote ? 1 : 0) - need, ceph: s.ceph && { ...s.ceph, have: less ? Math.min(s.ceph.copies - 1, hosts) : s.ceph.have, short: less ? 1 : s.ceph.short, gone }, ha: s.ha && { ...s.ha, off: s.ha.off || !!p.ha } };
}
export function statusOf(s: Sight): Status {
  const c = s.ceph, ha = s.ha?.used, stuck = !!c && (!c.ok || (c.lost > 0 && !c.brief)), dead = !s.quorate || s.spare < 0, spare = s.spare - s.maint.length;
  const away = [s.off.length ? (s.off.length === 1 ? `${s.off[0]} is off` : `${and(s.off)} are off`) : '', s.out ? `${s.out} is out for its rebuild` : '', s.maint.length ? `${and(s.maint)} ${s.maint.length === 1 ? 'is' : 'are'} in maintenance mode` : ''].filter(Boolean).join(', ');
  const nodes: Mark = { k: dead ? 'bad' : s.on < s.total || spare < 1 || s.maint.length ? 'warn' : 'ok', text: `${s.on} of ${s.total} nodes on`, note: away || undefined };
  const marks: Mark[] = [nodes];
  if (c) marks.push(c.ok && c.lost && c.brief ? { k: 'warn', text: 'Ceph is sorting its data', note: 'Some of it waits for a moment' } : !c.ok ? { k: 'bad', text: "Ceph doesn't answer completely" } : { k: stuck ? 'bad' : c.have < c.copies ? 'warn' : 'ok', text: `Ceph has ${stuck ? Math.min(c.have, 1) : c.have} of ${c.copies} copies`, note: stuck ? "Some data can't be used now" : c.moving ? 'It is copying data' : undefined });
  if (ha || s.ha?.off) marks.push(s.ha?.off ? { k: 'warn', text: 'HA is turned off' } : dead ? { k: 'bad', text: 'HA is off' } : spare < 1 ? { k: 'warn', text: 'HA has no node to spare' } : { k: 'ok', text: 'HA is ready' });
  if (c?.gone) return { tone: 'bad', word: 'Red', head: 'Data would be lost', text: `${c.gone === 1 ? '1 placement group has' : `${c.gone} placement groups have`} no complete copy without this node.`, marks: marks.map((m, i) => (i === 1 ? { k: 'bad', text: "Some of Ceph's data is only on this node" } : m)) };
  // green or yellow needs an answer to everything, and a recent one
  const known = s.part ? [nodes, ...(c ? [{ k: 'wait' as const, text: "Ceph's copies aren't known" }] : [])] : marks;
  if (s.old) return { tone: 'none', word: 'Not known', head: "The cluster doesn't answer now", text: 'This page asks again every few seconds. Below is what it knew last.', marks: known.map((m) => ({ ...m, k: 'wait' })) };
  if (s.part && !dead) return { tone: 'none', word: 'Not known', head: "The cluster didn't answer completely", text: 'This page asks again every few seconds.', marks: known };
  if (dead || stuck) {
    const what = dead ? (c ? (ha ? 'Ceph and HA have stopped' : 'Ceph and the cluster have stopped') : ha ? 'HA has stopped' : 'The cluster has stopped') : 'Ceph has stopped';
    return { tone: 'bad', word: 'Red', head: what, marks, text: dead ? (s.off.length ? `Too few nodes are on. Turn ${and(s.off)} on again, and ${c && ha ? 'both go on by themselves' : 'it goes on by itself'}.` : 'Too few nodes can reach each other. Look at the network between them.') : s.off.length ? `Turn ${and(s.off)} on again, and Ceph goes on by itself.` : "Look at Ceph's page to see what is missing." };
  }
  if (marks.some((m) => m.k === 'warn')) {
    const risk = spare < 1 && !!c && c.have < c.copies ? 'If another node or disk fails now, guests can stop and data can be lost.' : !!c && c.have < c.copies ? 'If another disk or node fails now, data can be lost.' : spare < 1 ? "If another node fails now, nothing can be changed, and HA can't help its guests." : 'Something is off or away, but another node may still fail.';
    return { tone: 'warn', word: 'Yellow', head: 'Working, but with less redundancy', text: risk, marks };
  }
  return { tone: 'ok', word: 'Green', head: 'Everything is fine', text: c ? 'Any one node or disk can fail without losing anything.' : 'Any one node can fail, and the others go on.', marks };
}

// ---- may the node go

/** What only the check before taking it out reads. */
export type Extra = {
  /** The agent's version per node, '' when it has none. */ agents: Record<string, string>; want: string;
  /** Without its disks: how many placement groups would be lost, and how many would stand still. null: Ceph didn't say. */ check: { only: number; pause: number } | null;
  /** Guests that fit on no other node. null: not known. */ room: string[] | null;
  /** Ceph managers of other nodes that don't run. */ mgrOff: string[]; /** Easyvisor's web server runs on the node. */ web?: boolean;
};
export type Health = { marks: Mark[]; red: string[]; /** Something waits to be updated on the nodes that stay. */ old: string[] };
export function healthOf(f: Facts, p: Plan, x: Extra, again = false): Health {
  const rest = others(f), m: Mark[] = [], old = upToDate(f), v = f.vers[rest.find((n) => f.vers[n]?.pve) ?? ''];
  const c = f.ceph, q = f.members.length, off = f.members.filter((y) => !y.online).map((y) => y.name), leaving = again && !f.osds.length;
  const lacks = rest.filter((n) => x.agents[n] !== x.want);
  if (f.here === f.node) m.push({ k: 'bad', text: `This page comes from ${f.node}`, note: 'Open Easyvisor on another node, because it stops working when this one goes off' });
  if (!again) {
    if (old.length) m.push({ k: 'warn', text: `${and(rest)} ${rest.length === 1 ? "doesn't have" : "don't have"} the latest versions`, note: old.join('. ') });
    else m.push({ k: 'ok', text: `${and(rest)} ${rest.length === 1 ? 'has' : 'have'} the latest versions`, note: [v?.pve && `Proxmox VE ${v.pve}`, v?.ceph && `Ceph ${v.ceph}`, !lacks.length && `Easyvisor agent ${x.want}`].filter(Boolean).join(', ') });
    if (lacks.length) m.push({ k: 'warn', text: `${and(lacks)} ${lacks.length === 1 ? "doesn't have" : "don't have"} Easyvisor's agent ${x.want}`, note: 'Every node keeps what was saved, but only the ones with the agent can go on with the rebuild' });
  }
  if (off.length) m.push({ k: 'bad', text: `${and(off)} ${off.length === 1 ? 'is' : 'are'} off`, note: `Turn ${off.length === 1 ? 'it' : 'them'} on first, or the cluster loses its majority when ${f.node} goes off` });
  else if (!f.quorate) m.push({ k: 'bad', text: "The nodes don't agree with each other", note: 'The cluster has no majority' });
  else m.push({ k: 'ok', text: `All ${q} nodes are on and agree with each other` });
  if (f.maint?.length) m.push({ k: 'bad', text: `${and(f.maint)} ${f.maint.length === 1 ? 'is' : 'are'} in maintenance mode`, note: 'It may still be updated or restart. Wait until that is over, or end that mode on its page' });
  for (const u of f.unread) m.push({ k: 'bad', text: `Couldn't read ${u}`, note: "So it isn't clear what depends on this node" });
  if (c) {
    const mons = f.cephAll?.mons ?? [], osds = f.cephAll?.osds ?? [], up = `${mons.filter((y) => y.up).length} of ${mons.length} monitors, ${osds.filter((y) => y.up).length} of ${osds.length} OSDs`;
    if (!c.ok) m.push({ k: 'bad', text: "Ceph doesn't answer completely" });
    else if (c.lost && c.brief) m.push({ k: 'bad', text: 'Ceph is sorting its data', note: 'This mostly takes seconds. Check again in a moment' });
    else if (c.lost) m.push({ k: 'bad', text: "Some of Ceph's data can't be used now", note: up });
    else if (c.short && !leaving) m.push({ k: 'bad', text: 'Ceph has fewer copies than it should', note: c.moving ? `It is still copying: ${c.moving} placement groups to go. Check again when it has finished` : up });
    else if (c.short) m.push({ k: 'ok', text: `Ceph works without the disks of ${f.node}`, note: 'With a copy less until the new disk is filled again' });
    else m.push({ k: 'ok', text: 'Ceph is healthy', note: `${up}, every copy in place` });
    if (x.check?.only && !leaving) m.push({ k: 'bad', text: `Data would be lost without ${f.node}`, note: `${x.check.only} placement groups have no other complete copy` });
    else if (x.check?.pause && !leaving) m.push({ k: 'warn', text: `Guests on Ceph freeze until ${f.node} is back`, note: `Without it, some data has fewer copies than its pool asks for. Move their disks off of Ceph, or shut them down` });
    else if (!x.check && f.osds.length) m.push({ k: 'bad', text: "Ceph didn't say whether data would be lost" });
    if (x.mgrOff.length) m.push({ k: 'warn', text: `The Ceph manager on ${and(x.mgrOff)} is off`, note: 'Start it on its Ceph page, so that another manager is ready' });
    const monsLeft = mons.filter((y) => y.up && y.host !== f.node).length, monsAll = mons.filter((y) => y.host !== f.node).length;
    if (mons.length > 1 && monsLeft < Math.floor(monsAll / 2) + 1) m.push({ k: 'bad', text: 'Too few Ceph monitors would be left', note: `Ceph stops when fewer than ${Math.floor(monsAll / 2) + 1} of them run` });
  }
  if (x.room?.length) m.push({ k: 'warn', text: `The other nodes have no room for ${and(x.room)}`, note: 'Shut some guests down, or they stay off meanwhile' });
  else if (toMove(f).length) m.push({ k: 'ok', text: f.ha.length ? `HA works, and the others have room for the guests of ${f.node}` : `The others have room for the guests of ${f.node}` });
  const web = p.big?.find((b) => b.path === WEB_DIR);
  if (x.web && !again && web) m.push({ k: 'ok', text: `Easyvisor's web server on ${f.node} will be saved too`, note: `On ${web.store}${web.node ? ` of ${web.node}` : ''}. It comes back by itself` });
  if (x.web && !again && !web) m.push({ k: 'warn', text: `Easyvisor's web server on ${f.node} isn't saved`, note: 'It would be erased with the system disk. Choose /opt/easyvisor under "Add more to save", and it comes back by itself' });
  const left = sightWithout(f, p);
  if (left.spare < 1 && !off.length) m.push({ k: 'warn', text: `No node is to spare while ${f.node} is away`, note: `If ${rest.length === 1 ? rest[0] : rest.length === 2 ? `${rest[0]} or ${rest[1]}` : 'one of the others'} goes off then, ${c && f.ha.length ? 'Ceph and HA stop' : c ? 'Ceph stops' : f.ha.length ? 'HA stops' : 'nothing can be changed'}` });
  if (again) return { marks: m, red: m.filter((y) => y.k === 'bad').map((y) => [y.text, y.note].filter(Boolean).join(': ')), old };
  return { marks: m, red: m.filter((y) => y.k === 'bad').map((y) => y.text), old };
}

/** Which other node takes each guest: the biggest first, each to where most memory is free. A guest that fits nowhere gets ''. */
export function spread(gs: { vmid: number; mem: number; /** nodes that may not take it */ not?: string[] }[], ns: { node: string; free: number }[]): Record<number, string> {
  const free = new Map(ns.map((n) => [n.node, n.free])), out: Record<number, string> = {};
  for (const g of [...gs].sort((a, b) => b.mem - a.mem)) {
    const to = [...free].filter(([n, x]) => x >= g.mem && !g.not?.includes(n)).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
    out[g.vmid] = to;
    if (to) free.set(to, free.get(to)! - g.mem);
  }
  return out;
}

// ---- the disks to put in

export type Need = { key: string; label: string; size: string; /** the size has a reference to the note below */ ref?: boolean; need?: string; must?: boolean; keep?: boolean };
/** Sizes that disks are sold in, or that people give virtual ones. */
const SIZES = [10, 16, 20, 32, 64, 120, 250, 500, 1000, 2000, 4000, 6000, 8000, 10000, 12000, 16000, 20000, 24000].map((g) => g * 1e9);
const NEARFULL = 0.85;
/** What Ceph needs on this node: `min` bytes to hold a copy of its data (0: nothing), and `max` beyond which space has no second home (Infinity: no limit). */
export function cephRoom(f: Facts): { min: number; max: number } | null {
  const r = f.ceph?.room;
  if (!r?.byHost) return null;
  const rest = r.hosts.filter((h) => h.name !== f.node && h.up).map((h) => h.size), k = r.copies - 1;
  if (rest.length < k) return { min: r.per / NEARFULL, max: Infinity };
  // the most a node can hold with every copy on another node: what the others can give, none of them more than one copy
  let max = Infinity;
  if (k > 0) {
    let lo = 0, hi = rest.reduce((a, x) => a + x, 0) / k;
    const fits = (t: number) => rest.reduce((a, x) => a + Math.min(x, t), 0) >= k * t * (1 - 1e-9);
    if (fits(hi)) lo = hi; else for (let i = 0; i < 50; i++) { const t = (lo + hi) / 2; if (fits(t)) lo = t; else hi = t; }
    max = lo;
  }
  return { min: rest.length < r.copies ? r.per / NEARFULL : 0, max };
}
export function disksNeeded(f: Facts, cluster: string): { list: Need[]; note: boolean } {
  const s = f.saved, list: Need[] = [], was = (d: { name: string; size?: number }) => [`was ${d.name}`, d.size ? size(d.size) : ''].filter(Boolean).join(', ');
  for (const d of (s?.disks ?? []).filter((x) => x.system)) list.push({ key: d.name, label: `System disk, ${was(d)}`, size: `Min ${size(16e9)}` });
  if (!list.length) list.push({ key: 'system', label: 'System disk', size: `Min ${size(16e9)}` });
  const rest = (s?.disks ?? []).filter((x) => !x.system && x.holds.length), ceph = rest.filter((x) => x.holds.every((h) => h.startsWith('osd.'))), name = cluster ? `Ceph (${cluster})` : 'Ceph';
  for (const d of rest.filter((x) => !ceph.includes(x))) list.push({ key: d.name, label: d.name + (d.size ? `, ${size(d.size)}` : ''), size: d.holds.join(', '), need: "Don't erase it: its data is still on it", must: true, keep: true });
  if (stays(f) && f.osds.length) {
    for (const d of ceph) list.push({ key: d.name, label: d.name + (d.size ? `, ${size(d.size)}` : ''), size: d.holds.join(', '), need: "Don't erase it: Ceph uses it again as it is", must: true, keep: true });
    return { list, note: false };
  }
  const count = Math.max(gaveOsds(f), ceph.length);
  if (!count || !f.ceph) return { list, note: false };
  const room = cephRoom(f), biggest = Math.max(0, ...ceph.map((d) => d.size ?? 0));
  const many = room?.min ? Math.min(count, Math.max(1, Math.ceil(room.min / Math.max(biggest * NEARFULL, 1e9)))) : 0;
  const min = room?.min ? SIZES.find((x) => x >= room.min / many) ?? 0 : 0;
  let ref = false;
  for (let i = 0; i < count; i++) {
    const d = ceph[i], max = room && Number.isFinite(room.max) && room.max > 0 ? room.max / Math.max(many || count, 1) : 0, odd = !min || (max > 0 && min >= max);
    const text = !odd && max ? `${min >= 1e12 === max >= 1e12 ? size(min).replace(/ .*/, '') : size(min)} to ${size(max)}` : !odd ? `Min ${size(min)}` : max ? `Up to ${size(max)}` : d?.size ? size(d.size) : 'Any size';
    const mark = !odd || !!max;
    ref ||= mark;
    list.push({ key: d?.name ?? `ceph${i}`, label: d ? `${name}, ${was(d)}` : name, size: text, ref: mark, must: many > 0, need: many ? (many === 1 ? 'Cluster needs 1 more drive' : `Cluster needs ${many} more drives`) : 'Optional, for additional storage' });
  }
  return { list, note: ref };
}

/** Can Ceph do without a disk in this node? Not when a copy has no other place. */
export const needsDisk = (f: Facts) => !!f.ceph && (cephRoom(f)?.min ? true : f.ceph.short > 0);

// ---- which disk becomes Ceph's

export type Choice = { dev: string; name: string; size: number; model: string; /** What is on it, '' for an empty one. */ holds: string; /** The volume group of an old OSD, which has to go first. */ vg?: string; /** Why it can't be used. */ no?: string; /** It held something else than Ceph's data before the rebuild, so it is never proposed. */ kept?: boolean };
/** The disks of the node, for Ceph. `mine`: OSDs that run on it. */
export function choices(disks: Disk[], s: Stacks, mine: number[]): Choice[] {
  return disks.map((d): Choice => {
    const all = [d, ...d.parts], ids = all.flatMap(osdsOn).map(Number), old = ids.length > 0 && ids.every((i) => !mine.includes(i)), vg = s.vgs?.find((g) => all.some((x) => g.on.includes(x.devpath)));
    const base = { dev: d.devpath, name: short(d.devpath), size: Number(d.size) || 0, model: d.model && d.model !== 'unknown' ? String(d.model).trim() : '' };
    if ((old || vg) && vg && /^ceph-/.test(vg.name) && !ids.some((i) => mine.includes(i))) return { ...base, vg: vg.name, holds: ids.length ? `Holds an old Ceph disk, ${and(ids.map((i) => `osd.${i}`))}. Nothing uses it now.` : 'Holds an old Ceph disk. Nothing uses it now.' };
    const no = wipeBlock(d, s, disks);
    if (no) return { ...base, holds: '', no };
    const used = all.filter((x) => x.used && x.used !== 'partitions').map((x) => String(x.used));
    return { ...base, holds: used.length ? `Holds data: ${[...new Set(used)].join(', ')}. Nothing uses it now.` : d.parts.length || (d.gpt && d.gpt !== '0') ? 'Has partitions, but nothing uses it now.' : '' };
  });
}
/** Mark the disks that held a pool or a storage before: that data may still be wanted, also when nothing uses it now. */
export function mindKept(list: Choice[], disks: Disk[], was: { name: string; size?: number; serial?: string; system?: number; holds: string[] }[]): Choice[] {
  const kept = was.filter((w) => !w.system && w.holds.some((h) => !h.startsWith('osd.')));
  return list.map((c) => {
    const sn = String(disks.find((d) => d.devpath === c.dev)?.serial ?? ''), known = !!sn && sn !== 'unknown';
    const w = kept.find((k) => (known && k.serial ? k.serial === sn : k.name === c.name && (!k.size || Math.abs(k.size - c.size) < k.size * 0.02)));
    return w && !c.no ? { ...c, kept: true, holds: `Held ${w.holds.join(', ')} before the rebuild. That data would be lost.` } : c;
  });
}
/** The disks to take without asking, or null when a person has to choose: too few empty ones, or more than there were and none that is known. */
export function pickDisks(list: Choice[], want: number, was: { name: string; size?: number }[], told?: Plan['disk']): Choice[] | null {
  if (want <= 0) return [];
  const told1 = told && list.find((c) => c.dev === told.dev && !c.no && (!c.holds || told.erase));
  const empty = list.filter((c) => !c.no && !c.holds && c.dev !== told?.dev);
  if (told1) return [told1];
  const same = empty.filter((c) => was.some((w) => w.name === c.name && (!w.size || Math.abs(w.size - c.size) < w.size * 0.02)));
  if (same.length >= want) return same.slice(0, want);
  return empty.length === want ? empty : null;
}

/** What went a little wrong, or is left for a person, once it is back. */
export function leftOver(f: Facts, p: Plan): string[] {
  const out: string[] = [], old = olderThan(f);
  if (old) out.push(`${f.node} has ${old.mine}, the others have ${old.others}. Moving a running guest to an older version can fail`);
  const mon = monitorOut(f);
  if (mon) out.push(mon);
  if (p.stay?.length) { const l = f.guests.filter((g) => p.stay!.includes(g.vmid) && g.status !== 'running'); if (l.length) out.push(`Still off, because they couldn't be moved: ${and(l.map((g) => g.name || String(g.vmid)))}`); }
  return out;
}
