// Smarter confirmations: every action goes through one
// dialog that asks only as hard as the action needs.
//   none   start, resume, open a console, back up, snapshot: no dialog
//   quick  shut down, restart, force stop, reset, pause, hibernate, close a shell, unlock: Enter confirms
//   typed  destroy, or risky actions on a guest tagged "critical"
//   block  can't be done right now; explains why
import { backupsHidden } from './rights.svelte';
import { opt } from './api';
import { backupsOf } from './guestbackups';

export type Fact = { t: string; k?: 'w' | 'b' };
export type DialogSpec = { level: 'none' | 'quick' | 'typed' | 'block'; title: string; body?: string; pre?: string; link?: { href: string; label: string }; facts?: Fact[]; name?: string; ok?: string; /** Instead of "Cancel". */ cancel?: string; /** Enter cancels: for a question that came up because of a key, where a second key press would lose something. */ stay?: boolean; danger?: boolean;
  /** A second way to do it: another button, which closes this dialog and then runs. */ alt?: { label: string; run: () => void } };

export const dialog = $state<{ current: DialogSpec | null; resolve: ((v: boolean) => void) | null }>({ current: null, resolve: null });

/** While several rows are done in one go (lib/batch.svelte.ts), their questions go there instead of on screen. */
let catcher: ((spec: DialogSpec) => Promise<boolean>) | null = null;
export const catchAsks = (f: typeof catcher) => { catcher = f; };
export const catching = () => !!catcher;

export function ask(spec: DialogSpec): Promise<boolean> {
  if (spec.level === 'none') return Promise.resolve(true);
  if (catcher) return catcher(spec);
  dialog.resolve?.(false);
  return new Promise((resolve) => {
    dialog.current = spec;
    dialog.resolve = resolve;
  });
}

export function closeDialog(v: boolean) {
  const r = dialog.resolve;
  dialog.current = null;
  dialog.resolve = null;
  r?.(v);
}

export type GuestFacts = {
  running: boolean; critical: boolean; protection: boolean; lock?: string; ha: boolean;
  snapshots: number; lastBackup: number | null; /** The user may not see all its backups. */ unseen?: boolean; busy: string[];
  /** Has a passed-through PCI device. */ pci?: boolean; /** A backup storage couldn't be read. */ unread?: boolean; /** Backup storages that can't be reached now. */ off?: string[];
};

/** Facts about a guest that change how hard to ask, read from the API now.
 *  `backups: false` skips looking through the backup storages, which is slow and only matters for destroy. */
export async function guestFacts(type: 'qemu' | 'lxc', node: string, vmid: number, backups = true): Promise<GuestFacts> {
  const B = `/nodes/${node}/${type}/${vmid}`;
  const [cfg, ha, snaps, tasks, saved, cur] = await Promise.all([
    opt<any>(B + '/config'), opt<any[]>('/cluster/ha/resources'), opt<any[]>(B + '/snapshot'),
    opt<any[]>('/cluster/tasks'), backups ? backupsOf(node, vmid, opt) : null, opt<any>(B + '/status/current'),
  ]);
  const tags = String(cfg?.tags ?? '').split(/[;,\s]+/).filter(Boolean);
  return {
    running: cur?.status === 'running', critical: tags.includes('critical'), protection: !!cfg?.protection, lock: cfg?.lock,
    pci: Object.keys(cfg ?? {}).some((k) => /^hostpci\d+$/.test(k)),
    ha: !!(ha ?? []).find((x) => x.sid === (type === 'qemu' ? 'vm:' : 'ct:') + vmid && x.state !== 'ignored'),
    snapshots: (snaps ?? []).filter((x) => x.name !== 'current').length, lastBackup: saved?.[0]?.ctime ?? null, unseen: !!backupsHidden(vmid), unread: !!saved?.missed, off: saved?.off,
    busy: (tasks ?? []).filter((t) => !t.endtime && String(t.id) === String(vmid)).map((t) => t.type),
  };
}

export type GuestOp = 'start' | 'shutdown' | 'reboot' | 'stop' | 'reset' | 'pause' | 'hibernate' | 'resume' | 'destroy' | 'unlock';

/** A clean shutdown is still running, and force stop may cancel it (Proxmox doesn't allow that for HA guests). */
export const cancelsShutdown = (f: GuestFacts) => !f.ha && f.busy.some((t) => t === 'qmshutdown' || t === 'vzshutdown');

/** The rules: build the dialog for one guest action from its facts. Pure, so it can be tested. */
export function guestDialog(op: GuestOp, kind: 'VM' | 'container', name: string, f: GuestFacts, now = Date.now() / 1000): DialogSpec {
  const facts: Fact[] = [];
  const cancels = op === 'stop' && cancelsShutdown(f);
  const busy = cancels ? f.busy.filter((t) => t !== 'qmshutdown' && t !== 'vzshutdown') : f.busy;
  if (cancels) facts.push({ t: 'Cancels the shutdown that is still running' });
  if (busy.length) facts.push({ k: 'w', t: `A task is still running on it (${busy.join(', ')})` });
  if (f.critical) facts.push({ k: 'w', t: 'Tagged critical' });
  if (op === 'start' || op === 'resume') return { level: 'none', title: '' };
  if (op === 'reset' || op === 'pause' || op === 'hibernate') {
    if (op === 'hibernate' && f.ha) return { level: 'block', title: `${name} can't hibernate`, body: "HA manages it, and Proxmox doesn't hibernate HA guests. Pause it or shut it down instead." };
    if (op === 'hibernate' && f.pci) return { level: 'block', title: `${name} can't hibernate`, body: "It has a passed-through PCI device, whose state can't be saved. Shut it down instead." };
    const verb = { reset: 'Reset', pause: 'Pause', hibernate: 'Hibernate' }[op];
    const body = { reset: `Restarts the ${kind} at once, like pressing its reset button. Unsaved data inside can be lost.`,
      pause: `Freezes the ${kind} until you resume it. It keeps its memory on the node, and is lost if the node restarts.`,
      hibernate: `Saves the ${kind}'s memory to disk and turns it off. Resuming picks up where it left off. This needs free space for its memory and can take a few minutes.` }[op];
    return { level: f.critical ? 'typed' : 'quick', title: `${verb} ${name}?`, body, ok: verb, danger: op === 'reset', facts, name };
  }
  if (op === 'shutdown' || op === 'reboot' || op === 'stop') {
    if (f.ha) facts.push({ t: op === 'reboot' ? 'HA manages it and will start it again if the restart fails' : 'HA manages it: it will stay stopped until you start it' });
    const verb = op === 'reboot' ? 'Restart' : op === 'stop' ? 'Force stop' : 'Shut down';
    const body = op === 'reboot' ? `Asks the ${kind}'s system to restart. Anything using it is unavailable for a minute or two.`
      : op === 'stop' ? `Cuts power to the ${kind} without asking it first. Unsaved data inside can be lost.` : `Asks the ${kind}'s system to shut down cleanly.`;
    return { level: f.critical ? 'typed' : 'quick', title: `${verb} ${name}?`, body, ok: verb, danger: op === 'stop', facts, name };
  }
  if (op === 'destroy') {
    if (f.running) return { level: 'block', title: `${name} is still running`, body: `Shut the ${kind} down first, then destroy it.` };
    if (f.protection) return { level: 'block', title: `${name} is protected`, body: `Protection is on, so Proxmox won't destroy this ${kind}. Turn it off in Options first if you really mean to.` };
    const age = f.lastBackup ? Math.round((now - f.lastBackup) / 86400) : null;
    facts.push(age === null && f.unread ? { k: 'w', t: "Couldn't check whether it has backups" } : age === null && f.off?.length ? { k: 'w', t: `No backup found, but ${f.off.join(', ')} can't be reached` } : age === null ? { k: 'w', t: f.unseen ? 'No backup that you can see' : 'Never backed up' } : age > 7 ? { k: 'w', t: `Last backup ${age} days ago` } : { t: !age ? 'Last backup today' : age === 1 ? 'Last backup 1 day ago' : `Last backup ${age} days ago` });
    if (f.snapshots) facts.push({ k: 'w', t: `${f.snapshots} snapshot${f.snapshots > 1 ? 's' : ''} will be deleted with it` });
    facts.push({ t: `It is also taken out of ${f.ha ? 'HA, ' : ''}replication and backup jobs` });
    return { level: 'typed', danger: true, title: `Destroy ${name}?`, body: `Deletes the ${kind} and its disks. This can't be undone.`, ok: 'Destroy', facts, name };
  }
  return { level: f.busy.length ? 'typed' : 'quick', title: `Unlock ${name}?`, body: `Removes the “${f.lock ?? 'unknown'}” lock. Only do this if nothing is still working on the ${kind}.`, ok: 'Unlock', facts, name };
}
