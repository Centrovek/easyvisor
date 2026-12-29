// The signed-in user's rights, kept up to date, for greying out what they
// can't do and for saying "you may not see this" instead of "there is none".
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { currentTicket, onAnswer, onWrite, opt, poll, settled, ticketUser, wentWrong } from './api';
import { anywhere, explain, placesWith, ROOT_ONLY, why, type Perms, type Rights } from './rights';

export const rights = $state<Rights & { user: string }>({ user: '', root: true, perms: null, known: null });

async function load() {
  const t = currentTicket(), user = ticketUser(t ?? '');
  if (!t || !user || user.startsWith('!tfa!')) return;
  if (user !== rights.user) Object.assign(rights, { user, root: user === 'root@pam', perms: null, known: null });
  if (rights.root) return; // may do everything
  const [perms, roles] = await Promise.all([opt<Perms>('/access/permissions'), rights.known ? null : opt<any[]>('/access/roles')]);
  if (user !== rights.user) return;
  // set only what changed: many buttons depend on it
  if (perms && JSON.stringify(perms) !== JSON.stringify(rights.perms)) rights.perms = perms;
  const admin = roles?.find((x) => x.roleid === 'Administrator');
  if (admin) rights.known = new Set(String(admin.privs ?? '').split(',').filter(Boolean));
}

let started = false;
/** Also right after signing in again. */
export function startRights() {
  load();
  if (started) return;
  started = true;
  poll(load, 30000);
  onWrite(settled(load, 500));
}

/** Why the user can't do something that takes a privilege ('A' or 'A|B') on a path; '' when they can. Join several with ||. */
export const need = (privs: string, path: string) => why(rights, privs, path);
/** The same for something that can be done in one place or another, such as a new guest in a pool. */
export const needSome = (priv: string) => (anywhere(rights, priv) ? '' : `You need ${priv}.`);
/** The same for creating a guest: allowed on the guest's own path, or in a pool. */
export const needNew = () => (need('VM.Allocate', '/vms/new') && !places('VM.Allocate', '/pool/').length ? 'You need VM.Allocate on all guests or on a pool.' : '');
/** The same for what Proxmox leaves to root@pam alone. */
export const rootOnly = () => (rights.root ? '' : ROOT_ONLY);
/** Below a path such as '/pool/', the IDs where the user has a privilege. */
export const places = (priv: string, below: string) => placesWith(rights, priv, below);

// Proxmox leaves these out of a storage's contents without saying so (check_volume_access in its source).
/** Why some guest disks on a storage may be missing from its contents; '' when all are listed. */
export const disksHidden = (storage: string) => { const s = `/storage/${storage}`; return need('Datastore.Allocate', s) && (need('Datastore.Audit', s) || need('VM.Config.Disk', '/vms')); };
/** The same for backups, of one guest or all, on one storage or all. */
export const backupsHidden = (vmid?: number | string, storage?: string) => { const s = storage ? `/storage/${storage}` : '/storage'; return need('Datastore.Allocate', s) && (need('Datastore.AllocateSpace', s) || need('VM.Backup', vmid ? `/vms/${vmid}` : '/vms')); };

/** For a button: `{...lock(need(…), busy)}` turns it off, with the reason as its tooltip. `title` is the tooltip when it's on. */
export const lock = (reason: string, off = false, title?: string) => ({ disabled: off || !!reason, title: reason || title });

// ---- what Proxmox refused to show --------------------------------------------------

const refusals = new SvelteMap<string, string>();
const lost = new SvelteSet<string>();
const key = (path: string) => (path.startsWith('/pools?') ? path : path.split('?')[0]);
onAnswer((path, status, message) => {
  const k = key(path);
  if (status === 403) { if (refusals.get(k) !== message) refusals.set(k, message); }
  else if (status >= 200 && status < 300 && refusals.has(k)) refusals.delete(k);
  if (wentWrong(status, message)) lost.add(k);
  else if (status !== 401) lost.delete(k);
});
/** Whether Proxmox last refused to show this to the user (403), so its absence says nothing. */
export const denied = (path: string) => refusals.has(key(path));
/** Whether the last request for this went wrong, so finding nothing doesn't mean there is none. Tiles with this `path` say so themselves. */
export const unread = (path: string) => lost.has(key(path));
/** What it would take to see it, in words. */
export const deniedWhy = (path: string) => { const m = refusals.get(key(path)); return m === undefined ? '' : explain(m)?.text ?? 'Proxmox refused it.'; };
