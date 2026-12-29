// Restore, protect, annotate and delete backups. The same actions serve a guest's
// Backups page and a storage's Contents page (where the backups of guests
// that are gone can be found).
import { poolField } from './poolfield';
import { opt, write, waitTask, taskOk } from './api';
import { ask as lookup } from './downloads';
import { goesToo } from './batch.svelte';
import { ask, guestFacts, type GuestFacts } from './confirm.svelte';
import { cluster, allGuests, nodes, refresh, type Res } from './cluster.svelte';
import { openForm, clean, type Field, type Opt, type Vals } from './form.svelte';
import { apiType, backupsOf, kv, type Kind } from './guest.svelte';

/** A backup as a storage's content list gives it, plus where it was read. */
export type Backup = { volid: string; storage: string; node: string; ctime: number; size?: number; vmid?: number; format?: string; subtype?: string; notes?: string; protected?: number | boolean };

/** VM or container backup; null for something that can't be told. */
export function backupKind(b: Pick<Backup, 'volid' | 'format' | 'subtype'>): Kind | null {
  if (b.format === 'pbs-vm' || b.subtype === 'qemu' || /:backup\/vzdump-qemu-/.test(b.volid)) return 'vm';
  if (b.format === 'pbs-ct' || b.subtype === 'lxc' || /:backup\/vzdump-(lxc|openvz)-/.test(b.volid)) return 'ct';
  return null;
}

export type BackupConfig = { cfg: Record<string, string>; name?: string; uid?: string; storages: string[]; unknownStorage: boolean };

/** Read the guest config stored in a backup (GET vzdump/extractconfig). */
export function parseBackupConfig(text: string): BackupConfig {
  const cfg: Record<string, string> = {};
  const storages = new Set<string>();
  let unknownStorage = false;
  let main = true;
  for (const line of text.split('\n')) {
    const map = /^#qmdump#map:(\S+?):(\S+?):(\S*?):(\S*?):$/.exec(line.trim());
    if (map) { if (map[3]) storages.add(map[3]); else unknownStorage = true; continue; }
    if (line.startsWith('[')) main = false; // snapshots and other sections
    const m = main && /^([a-z][\w-]*):\s*(.*?)\s*$/.exec(line);
    if (m) cfg[m[1]] = m[2];
  }
  return { cfg, name: cfg.name ?? cfg.hostname, uid: kv(cfg.meta).uid, storages: [...storages], unknownStorage };
}

/** A container's own mount points (not folders of the node), as [path, is it in backups]. */
const ownMounts = (cfg: Record<string, any>) => Object.entries(cfg).filter(([k, v]) => /^mp\d+$/.test(k) && !/^(volume=)?\//.test(String(v))).map(([, v]) => ({ mp: kv(v).mp, backed: kv(v).backup === '1' }));

/** Mount points whose data a restore over this container deletes without bringing it back. */
export function lostMounts(now: Record<string, any>, backup: Record<string, string>): string[] {
  const saved = new Set(ownMounts(backup).filter((m) => m.backed).map((m) => m.mp));
  return ownMounts(now).filter((m) => !saved.has(m.mp)).map((m) => m.mp);
}

/** What restoring over a guest does to it, in words. */
export function replaceWarning(kind: Kind, name: string, when: string, f: Pick<GuestFacts, 'snapshots'>, lost: string[] | null): string {
  const s = [`This replaces ${name}.`];
  if (kind === 'vm') s.push('The disks it has now are deleted and replaced by the ones in the backup; a disk that isn\'t in the backup is kept, but detached.');
  else s.push('All its disks and mount points are deleted and replaced by what is in the backup. Folders of the node that are mounted in it aren\'t touched.');
  s.push(`Everything changed since ${when} is lost, and this can't be undone.`);
  if (f.snapshots) s.push(`Its ${f.snapshots} snapshot${f.snapshots === 1 ? ' is' : 's are'} deleted too.`);
  if (lost === null) s.push('The backup\'s settings can\'t be read, so check first that every mount point is in it: one that isn\'t loses its data.');
  else if (lost.length) s.push(`NOT in this backup, so the data is gone for good: ${lost.join(', ')}.`);
  return s.join(' ');
}

/** The API parameters for a restore, from the form's values. */
export function restoreParams(kind: Kind, b: Pick<Backup, 'volid'>, v: Vals, overId?: number): Record<string, string | number> {
  const over = v.mode === 'over' && overId != null;
  return clean({
    vmid: over ? overId : v.vmid,
    ...(kind === 'vm' ? { archive: b.volid } : { ostemplate: b.volid, restore: 1 }),
    force: over && 1,
    storage: v.storage,
    unique: !over && v.unique && 1,
    [kind === 'vm' ? 'name' : 'hostname']: v.name,
    cores: v.cores, memory: v.memory, sockets: kind === 'vm' && v.sockets,
    unprivileged: kind === 'ct' && v.priv,
    bwlimit: v.bwlimit && String(+v.bwlimit * 1024),
    start: v.start && !v.live && 1,
    'live-restore': kind === 'vm' && v.live && 1,
    'ha-managed': !over && v.ha && 1,
    'allow-identity-mismatch': over && v.mismatch && 1,
  });
}

/** The API path of one volume. Slashes stay as they are, like the stock UI sends them. */
export const volumePath = (b: Pick<Backup, 'node' | 'storage' | 'volid'>) => `/nodes/${b.node}/storage/${encodeURIComponent(b.storage)}/content/${b.volid.split('/').map(encodeURIComponent).join('/')}`;

const day = (t: number, seconds = false) => new Date(t * 1000).toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fail = (title: string, body: string) => ask({ level: 'block', title, body: body.length > 500 ? body.slice(0, 500) + '…' : body });
const whole = (min: number, max = 1e9) => (x: string) => (/^\d+$/.test(x) && +x >= min && +x <= max ? undefined : `A whole number from ${min}${max < 1e9 ? ` to ${max}` : ''}.`);
const usedId = (id: string | number) => cluster.resources.some((r) => (r.type === 'qemu' || r.type === 'lxc') && String(r.vmid) === String(id));

/** The guest a backup came from, if it still exists with the same type. */
export const sourceGuest = (b: Backup, kind: Kind): Res | undefined => allGuests().find((g) => g.type === apiType(kind) && b.vmid != null && String(g.vmid) === String(b.vmid));

/** Nodes that can read this backup. */
function readers(b: Backup): string[] {
  const at = cluster.resources.filter((r) => r.type === 'storage' && r.storage === b.storage);
  const online = new Set(nodes().filter((n) => n.status === 'online').map((n) => n.node!));
  const l = at.some((r) => r.shared) ? at.filter((r) => r.status === 'available' && online.has(r.node!)).map((r) => r.node!) : [];
  return [b.node, ...l.filter((n) => n !== b.node).sort()];
}

/** Open the restore dialog. `prefer` is what it starts on: over the guest, or a new one next to it. */
export async function restoreBackup(b: Backup, prefer: 'over' | 'new', done: () => unknown = () => {}): Promise<void> {
  const kind = backupKind(b);
  if (!kind) { await fail("Can't restore this", 'Easyvisor can\'t tell whether this is a backup of a VM or of a container.'); return; }
  const type = apiType(kind), word = kind === 'vm' ? 'VM' : 'container';
  const from = readers(b);
  const g = sourceGuest(b, kind);
  const canOver = !!g && from.includes(g.node!);
  const B = g ? `/nodes/${g.node}/${type}/${g.vmid}` : '';

  const [text, facts, cur, now, next] = await Promise.all([
    opt<string>(`/nodes/${b.node}/vzdump/extractconfig?volume=${encodeURIComponent(b.volid)}`),
    canOver ? guestFacts(type, g.node!, g.vmid!) : null,
    canOver ? opt<any>(B + '/status/current') : null,
    canOver ? opt<any>(B + '/config') : null,
    opt<number>('/cluster/nextid'),
  ]);
  const saved = text ? parseBackupConfig(text) : null;
  const name = g?.name ?? String(g?.vmid ?? '');
  const when = day(b.ctime);
  const lost = kind === 'vm' ? [] : saved && now ? lostMounts(now, saved.cfg) : null;
  // newer Proxmox versions refuse to put one guest's backup over another; older ones have no uid (and no such option)
  const mismatch = !!cur?.uid && (saved ? !!saved.uid && saved.uid !== cur.uid : true);
  const isOver = (v: Vals) => canOver && v.mode === 'over';
  const target = (v: Vals) => (isOver(v) ? g!.node! : v.node || from[0]);

  // why the guest can't be replaced right now
  const blocked = () => {
    if (facts?.protection) return `${name} is protected. Turn protection off in its Options first, or restore as a new ${word}.`;
    const live = allGuests().find((x) => x.type === type && x.vmid === g!.vmid);
    if (live ? live.status !== 'stopped' : facts?.running) return `${name} is still running. Shut it down first, or restore as a new ${word}.`;
  };

  // the form asks for choices again on every change, so read each node's storages once
  const seen = new Map<string, Promise<any[] | null>>();
  const storages = async (v: Vals): Promise<Opt[]> => {
    const node = target(v);
    if (!seen.has(node)) seen.set(node, opt<any[]>(`/nodes/${node}/storage?content=${kind === 'vm' ? 'images' : 'rootdir'}&enabled=1`));
    const l = ((await seen.get(node)) ?? []).filter((s) => s.active);
    const o = l.map((s) => [s.storage, `${s.storage} · ${s.avail ? Math.round(s.avail / 1e9) + ' GB free' : s.type}`] as Opt);
    // a container always goes to one storage: left out, Proxmox would use "local", not the one it was on
    if (kind === 'ct') {
      const was = String((isOver(v) && now?.rootfs) || saved?.cfg.rootfs || '').split(':')[0];
      return o.sort((a, z) => Number(z[0] === was) - Number(a[0] === was));
    }
    const have = new Set(l.map((s) => s.storage));
    const same = !saved || (!saved.unknownStorage && saved.storages.every((s) => have.has(s)));
    return same ? [['', saved?.storages.length ? `same as in the backup (${saved.storages.join(', ')})` : 'same as in the backup'], ...o] : o;
  };

  const fields: Field[] = [];
  if (canOver) fields.push({ k: 'mode', label: 'Restore', type: 'select', def: prefer, wide: true, options: [['over', `over ${name} (${g.vmid}), replacing it`], ['new', `as a new ${word}, leaving ${name} as it is`]], check: (x) => (x === 'over' ? blocked() : undefined) });
  if (from.length > 1) fields.push({ k: 'node', label: 'Node', type: 'select', def: g && from.includes(g.node!) ? g.node! : from[0], options: from.map((n) => [n, n] as Opt), show: (v) => !isOver(v) });
  fields.push(
    { k: 'vmid', label: 'Guest ID', def: b.vmid && !usedId(b.vmid) ? String(b.vmid) : String(next ?? ''), req: true, show: (v) => !isOver(v), check: (x) => (usedId(x) ? 'Another guest has this ID.' : whole(100, 999999999)(x)) },
    { ...poolField(), show: (v) => !isOver(v) },
    { k: 'storage', label: 'Disk storage', type: 'select', req: kind === 'ct', options: storages, help: kind === 'ct' ? 'All its volumes go here' : undefined },
    { k: 'name', label: 'Name', placeholder: saved?.name ?? 'from the backup', help: 'Empty keeps the name in the backup', check: (x) => (/^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(x) ? undefined : 'Letters, digits, - and . only.') },
    { k: 'start', label: 'Start it when restored', type: 'check', show: (v) => !v.live },
    { k: 'unique', label: 'New network addresses (MAC)', type: 'check', def: g ? '1' : '', help: 'Needed when the original stays in use on the same network', show: (v) => !isOver(v), more: true },
    { k: 'cores', label: 'CPU cores', placeholder: saved?.cfg.cores ?? 'from the backup', check: whole(1, 8192), more: true },
    { k: 'memory', label: 'Memory', unit: 'MB', placeholder: saved?.cfg.memory ?? 'from the backup', check: whole(16), more: true },
  );
  if (kind === 'vm') fields.push({ k: 'sockets', label: 'CPU sockets', placeholder: saved?.cfg.sockets ?? 'from the backup', check: whole(1, 4), more: true });
  else fields.push({ k: 'priv', label: 'Privileges', type: 'select', options: [['', 'same as in the backup'], ['1', 'unprivileged'], ['0', 'privileged']], more: true });
  fields.push({ k: 'bwlimit', label: 'Speed limit', unit: 'MiB/s', placeholder: 'storage default', help: '0 for no limit', check: whole(0), more: true });
  if (kind === 'vm' && b.format === 'pbs-vm') fields.push({ k: 'live', label: 'Start right away and restore while it runs', type: 'check', help: 'If the restore fails, what the VM wrote in the meantime can be lost', more: true });
  fields.push({ k: 'ha', label: 'Add it to HA', type: 'check', show: (v) => !isOver(v), more: true });
  if (mismatch) fields.push({ k: 'mismatch', label: `Use it even if it's the backup of another ${word}`, type: 'check', show: isOver, help: saved ? `This backup was made of a different ${word} that had the same ID.` : 'Proxmox may refuse the restore without this.' });
  if (canOver) fields.push({ k: 'confirm', label: `Type ${name} to confirm`, req: true, wide: true, show: isOver, check: (x) => (x.trim() === name ? undefined : `Type ${name} exactly.`) });

  openForm({
    title: `Restore ${saved?.name ?? (g ? name : `${word} ${b.vmid ?? ''}`)}`,
    intro: `Backup from ${when}, on ${b.storage}.${canOver ? '' : g ? ` ${name} still exists on ${g.node}, which can't read this storage, so this makes a new ${word}.` : ''}`,
    warn: (v) => (isOver(v) ? replaceWarning(kind, name, when, facts!, lost) : undefined),
    ok: (v) => (isOver(v) ? `Replace ${name}` : 'Restore'),
    danger: isOver,
    fields,
    submit: async (v) => {
      const over = isOver(v);
      if (over && mismatch && saved && !v.mismatch) throw new Error(`This is the backup of a different ${word}. Tick the box above if you mean to put it over ${name}.`);
      const node = target(v);
      const upid = await write<string>('POST', `/nodes/${node}/${type}`, { ...restoreParams(kind, b, v, g?.vmid), ...(!over && v.pool ? { pool: v.pool } : {}) });
      // a restore can take hours, so the dialog closes and the task list shows how far it is
      waitTask(node, upid, 12 * 3600).then(async (st) => {
        await refresh();
        done();
        if (!taskOk(st) && st !== 'timeout') await fail("The restore didn't finish", `${st}${over ? ` · ${name} may be incomplete or gone. The backup is still there, so you can restore it again.` : ''}`);
      });
    },
  });
}

/** Turn protection on or off. A protected backup can't be deleted, by hand or by a schedule's clean-up. */
export async function protectBackup(b: Backup): Promise<void> {
  try { await write('PUT', volumePath(b), { protected: b.protected ? 0 : 1 }); }
  catch (e) { await fail(b.protected ? "Couldn't remove the protection" : "Couldn't protect the backup", msg(e)); }
}

/** Edit a backup's notes. The list only has their first line, so the whole text is read first. */
export async function editNotes(b: Backup, done: () => unknown): Promise<void> {
  let notes: string;
  try { notes = String((await lookup<any>(volumePath(b)))?.notes ?? ''); }
  catch (e) { await fail("Couldn't read the notes", msg(e)); return; }
  openForm({
    title: 'Backup notes', ok: 'Save',
    intro: `Backup from ${day(b.ctime)}, on ${b.storage}. Lists show the first line.`,
    fields: [{ k: 'notes', label: 'Notes', type: 'textarea', def: notes }],
    submit: async (v) => { await write('PUT', volumePath(b), { notes: v.notes }); },
    done: () => { done(); },
  });
}

/** Delete a backup after asking; the last one of a guest needs its name typed. */
export async function deleteBackup(b: Backup): Promise<void> {
  if (b.protected) { await ask({ level: 'block', title: 'This backup is protected', body: 'Remove its protection first if you really mean to delete it.' }); return; }
  const kind = backupKind(b);
  const g = kind ? sourceGuest(b, kind) : undefined;
  const who = g?.name ?? (b.vmid ? `guest ${b.vmid}` : '');
  const others = b.vmid ? (await backupsOf(b.node, b.vmid, opt)).filter((x) => x.volid !== b.volid && !goesToo((k) => k.endsWith(x.volid))).length : 1;
  const ok = await ask({
    level: others ? 'quick' : 'typed', danger: true, ok: 'Delete', name: g?.name ?? String(b.vmid ?? ''),
    title: `Delete the backup from ${day(b.ctime, true)}?`, body: who ? `A backup of ${who} on ${b.storage}. This can't be undone.` : `It is on ${b.storage}. This can't be undone.`,
    facts: others ? [] : [{ k: 'w', t: g ? `It's the only backup of ${who} found` : `It's the only backup of ${who} found, and that guest is gone` }],
  });
  if (ok) await removeVolume(b, 'the backup');
}

/** Delete one volume, without asking, and say what went wrong if it fails. */
export async function removeVolume(b: Pick<Backup, 'node' | 'storage' | 'volid'>, what: string): Promise<void> {
  try {
    const upid = await write<string | null>('DELETE', volumePath(b));
    const st = upid ? await waitTask(b.node, upid, 600) : 'OK';
    if (st === 'timeout') await fail('Still deleting', 'It has been running for 10 minutes; see Tasks.');
    else if (!taskOk(st)) await fail(`Couldn't delete ${what}`, st);
  } catch (e) { await fail(`Couldn't delete ${what}`, msg(e)); }
}
