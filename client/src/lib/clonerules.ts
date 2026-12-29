// The rules for cloning and templates (lib/clone.ts), without any API calls.
import type { Res } from './cluster.svelte';
import type { DialogSpec, Fact, GuestFacts } from './confirm.svelte';
import { clean, type Vals } from './form.svelte';

export const isCt = (g: Res) => g.type === 'lxc';

/** A container's volumes: the storages they're on, and folders or devices of the node itself, which can't be cloned. */
export function ctVolumes(cfg: Record<string, unknown> | null): { stores: string[]; binds: string[] } {
  const vols = Object.entries(cfg ?? {}).filter(([k]) => /^(rootfs|mp\d+)$/.test(k)).map(([, v]) => String(v).split(',')[0].replace(/^volume=/, ''));
  return { stores: [...new Set(vols.filter((v) => !v.startsWith('/')).map((v) => v.split(':')[0]))], binds: vols.filter((v) => v.startsWith('/')) };
}

/** Fixed addresses a container would share with its copy. */
export const fixedIps = (cfg: Record<string, unknown> | null) => Object.entries(cfg ?? {}).filter(([k]) => /^net\d+$/.test(k))
  .flatMap(([, v]) => [...String(v).matchAll(/(?:^|,)ip6?=([^,]*\d\/\d+)/g)].map((m) => m[1]));

/** What to send to Proxmox. Pure, so it can be tested. */
export function cloneParams(g: Res, v: Vals): Record<string, string | number> {
  const full = v.mode !== 'clone';
  return { ...clean({
    newid: v.vmid, [isCt(g) ? 'hostname' : 'name']: v.name, pool: v.pool, snapname: v.snap,
    target: v.node !== g.node ? v.node : '', storage: full ? v.storage : '', format: full && !isCt(g) ? v.format : '',
    bwlimit: full && v.bwlimit && String(+v.bwlimit * 1024), // KiB/s; 0 lifts the storage's own limit
  }), full: full ? 1 : 0 };
}

/** The question before turning a guest into a template, or why it can't be one. Pure, so it can be tested. */
export function templateDialog(kind: string, name: string, f: GuestFacts): DialogSpec {
  const no = (body: string): DialogSpec => ({ level: 'block', title: `${name} can't become a template yet`, body });
  if (f.running) return no(`Shut the ${kind} down first.`);
  if (f.snapshots) return no(`It has ${f.snapshots} snapshot${f.snapshots > 1 ? 's' : ''}, and Proxmox doesn't allow templates with snapshots. Delete ${f.snapshots > 1 ? 'them' : 'it'}, or clone the ${kind} and turn the clone into a template.`);
  if (f.lock) return no(`It is locked (${f.lock}); another task may be using it.`);
  const facts: Fact[] = [];
  if (f.busy.length) facts.push({ k: 'w', t: `A task is still running on it (${f.busy.join(', ')})` });
  if (f.critical) facts.push({ k: 'w', t: 'Tagged critical' });
  if (f.ha) facts.push({ k: 'w', t: "HA manages it, but a template can't run; take it out of HA" });
  return { level: f.critical ? 'typed' : 'quick', title: `Turn ${name} into a template?`, ok: 'Turn into template', facts, name,
    body: `It can't be started any more, only copied. This can't be undone, but a full copy of the template is a normal ${kind} again.` };
}

/** Proxmox refuses to change a locked container through its API, so locks are removed on the command line. */
export const unlockCommand = (g: Res, id: number | string = g.vmid!) => `${isCt(g) ? 'pct' : 'qm'} unlock ${id}`;

/** What a failed clone left behind. `copy` is null when Proxmox removed the unfinished guest. */
export type Leftover = { copy: { lock?: string } | null; sourceLock?: string };

/** Say why a clone failed, what it left behind, and how to clean that up. Nothing is unlocked or deleted without asking. */
export function failedClone(g: Res, name: string, vmid: string, status: string, left: Leftover): DialogSpec {
  const from = g.name ?? String(g.vmid);
  const how = (id: number | string) => `“${unlockCommand(g, id)}” in a shell on ${g.node}`;
  const facts: Fact[] = [];
  if (left.copy) facts.push({ k: 'w', t: `The unfinished copy ${name} (${vmid}) is still there. ${left.copy.lock ? `It is locked (${left.copy.lock}): remove the lock with ${how(vmid)}, then destroy it.` : 'Destroy it.'}` });
  if (left.sourceLock) facts.push({ k: 'w', t: `${from} (${g.vmid}) is still locked (${left.sourceLock}). If no other task is using it, remove the lock with ${how(g.vmid!)}.` });
  return { level: 'block', title: `Copying ${from} to ${name} didn't finish`, facts,
    body: status === 'unexpected status' ? 'The copy was cut off before it finished, for example because its task was stopped or the node restarted.' : status };
}
