// Moving a guest's disks: to another storage, to another guest on the same
// node, and an unused disk back into its own guest. The rules are in
// moverules.ts. Copying can take hours, so the dialog closes once the task has
// started; the task list shows how far it is.
import { opt, write, waitTask, taskOk } from './api';
import { guests } from './cluster.svelte';
import { ask } from './confirm.svelte';
import { putCfg, type G } from './editors';
import { openForm, clean, type Field, type Opt } from './form.svelte';
import { dotChar, statusOf } from './status';
import { bus, parse, prop } from './devices';
import { bootsFrom, formatOf, formatsOf, freeSlot, isProtected, misfits, mountedAt, obstacle, places, SLOTS, storageOf, uses, volume, type Way } from './moverules';

type Cfg = Record<string, any>;
type Store = { storage: string; type?: string; active?: number; avail?: number; formats?: { supported?: string[] }; format?: unknown };

const path = (g: { type: string; node?: string; vmid?: number }) => `/nodes/${g.node}/${g.type}/${g.vmid}`;
const kindOf = (g: G) => (g.type === 'lxc' ? 'ct' : 'vm');
const word = (g: G) => (g.type === 'lxc' ? 'container' : 'VM');
const who = (g: G) => g.name ?? String(g.vmid);
const disk = (key: string) => (key === 'rootfs' ? 'the root disk' : key);
const stop = (title: string, body: string) => ask({ level: 'block', title, body });

/** Start the task, then wait for it behind the closed dialog and say so if it fails. */
async function run(g: G, failed: string, p: Record<string, string | number>) {
  const upid = await write<string>('POST', `${path(g)}/${g.type === 'lxc' ? 'move_volume' : 'move_disk'}`, p);
  waitTask(g.node, upid, 86400).then((st) => { if (!taskOk(st)) stop(st === 'timeout' ? 'Still moving after a day' : failed, st === 'timeout' ? 'See Tasks for how it goes.' : st); });
}

/** Read the guest as it is now, and stop with the reason if this can't be done. */
async function ready(way: Way, g: G, key: string, title: string): Promise<{ cfg: Cfg; raw: string; snaps: string[]; running: boolean } | null> {
  const [cfg, list, status, pending] = await Promise.all([opt<Cfg>(path(g) + '/config'), opt<any[]>(path(g) + '/snapshot'), opt<any>(path(g) + '/status/current'), opt<any[]>(path(g) + '/pending')]);
  const raw = String(cfg?.[key] ?? '');
  if (!cfg || !raw) { await stop(title, cfg ? `${who(g)} doesn't have this disk any more.` : `Couldn't read the settings of ${who(g)}.`); return null; }
  const vol = volume(raw);
  const names = (list ?? []).map((s) => s.name).filter((n) => n !== 'current');
  const used = await Promise.all(names.map(async (n) => uses(await opt<Cfg>(`${path(g)}/config?snapshot=${encodeURIComponent(n)}`), vol)));
  const snaps = names.filter((_, i) => used[i]);
  const w = pending?.find((e) => e.key === key);
  const running = status?.status === 'running';
  const no = obstacle(way, kindOf(g), key, { name: who(g), running, waiting: !!w && (w.pending !== undefined || !!w.delete), inSnapshot: snaps.length > 0, template: !!cfg.template });
  if (no) { await stop(title, no); return null; }
  return { cfg, raw, snaps, running };
}

// ---- to another storage ------------------------------------------------------------

export async function moveToStorage(g: G, key: string): Promise<void> {
  const ct = g.type === 'lxc';
  const [r, stores] = await Promise.all([ready('storage', g, key, `Can't move ${disk(key)} now`), opt<Store[]>(`/nodes/${g.node}/storage?content=${ct ? 'rootdir' : 'images'}&enabled=1&format=1`)]);
  if (!r) return;
  const now = storageOf(r.raw), fmt = formatOf(r.raw), size = prop(parse(r.raw), 'size');
  // a TPM keeps its format; the storage of a container's volumes decides theirs
  const formats = new Map((stores ?? []).map((s) => [s.storage, ct || key.startsWith('tpmstate') ? [] : formatsOf(s)]));
  const many = (s: string) => (formats.get(s)?.length ?? 0) > 1;
  // the storage it is on now makes sense only for changing the format
  const list = (stores ?? []).filter((s) => s.active && (s.storage !== now || many(now))).sort((a, b) => Number(a.storage === now) - Number(b.storage === now));
  if (!list.length) { await stop(`Nowhere to move ${disk(key)}`, `${g.node} has no other storage that holds ${ct ? 'container volumes' : 'VM disks'}.`); return; }
  openForm({
    title: `Move ${disk(key)} of ${who(g)}`, ok: 'Move',
    intro: `${size ? size + ' on ' : 'On '}${now} now. ${r.running ? 'The VM can keep running meanwhile.' : `Keep the ${word(g)} off until the copy is done.`}`,
    warn: r.snaps.length ? `Snapshots don't move along. ${r.snaps.length > 1 ? 'Snapshots' : 'Snapshot'} ${r.snaps.map((n) => `“${n}”`).join(', ')} still need${r.snaps.length > 1 ? '' : 's'} the old copy, so it stays as an unused disk.` : undefined,
    fields: [
      { k: 'storage', label: 'To', type: 'select', req: true, def: list[0].storage, options: list.map((s): Opt => [s.storage, `${s.storage}${s.storage === now ? ' (where it is now)' : ''} · ${s.avail ? Math.round(s.avail / 1e9) + ' GB free' : s.type}`]),
        check: (x, v) => (x === now && (v.format || fmt) === fmt ? `It's already there as ${fmt}. Choose another format or storage.` : undefined) },
      { k: 'format', label: 'Disk format', type: 'select', def: '', show: (v) => many(v.storage),
        options: (v) => [['', `same as now (${fmt}), if it can`], ...(formats.get(v.storage) ?? []).map((f): Opt => [f, f === 'qcow2' ? 'qcow2 (allows snapshots)' : f])] },
      ...(r.snaps.length ? [] : [{ k: 'delete', label: 'Delete the old copy when done', type: 'check' as const, help: 'Otherwise it stays as an unused disk and keeps using space' }]),
    ],
    submit: (v) => run(g, `Moving ${disk(key)} of ${who(g)} didn't finish`, clean({ [ct ? 'volume' : 'disk']: key, storage: v.storage, format: v.format, delete: v.delete ? 1 : '', digest: r.cfg.digest })),
  });
}

// ---- to another guest, or back into this one --------------------------------------------

/** "Attach as" and its number, for the guest whose settings `cfg` gives. */
const slotFields = (as: Opt[], raw: string, cfg: (target: string) => Cfg | undefined, options: Field['options'] = as): Field[] => [
  { k: 'as', label: 'Attach as', type: 'select', req: true, def: as[0][0], options, check: (x, v) => {
    const bad = misfits(raw, x), c = cfg(v.target);
    if (bad.length) return `This disk uses ${bad.join(' and ')}, which ${x === 'virtio' ? 'VirtIO' : x.toUpperCase()} disks don't have. Turn that off first.`;
    if (c && !v.n && !freeSlot(c, x)) return 'All its places of this kind are taken.';
    const path = prop(parse(raw), 'mp'), at = c && x === 'mp' && path && mountedAt(c, path);
    return at ? `It already has something mounted at ${path} (${at}).` : undefined;
  } },
  { k: 'n', label: 'Number', placeholder: 'next free', more: true, check: (x, v) => (!/^\d+$/.test(x) || +x >= SLOTS[v.as] ? `A number from 0 to ${SLOTS[v.as] - 1}.` : cfg(v.target) && v.as + +x in cfg(v.target)! ? `${v.as + +x} is taken.` : undefined) },
];
const slot = (cfg: Cfg, as: string, n: string) => (n ? as + +n : freeSlot(cfg, as));

export async function giveToGuest(g: G, key: string): Promise<void> {
  const ct = g.type === 'lxc';
  const r = await ready('guest', g, key, `Can't give ${key} away now`);
  if (!r) return;
  const others = guests().filter((x) => x.type === g.type && x.node === g.node && x.vmid !== g.vmid);
  if (!others.length) { await stop(`No other ${word(g)} on ${g.node}`, `A disk can only go to another ${word(g)} on the same node. Migrate one of them first.`); return; }
  // the form asks for choices again on every change, so read each guest once
  const seen = new Map<string, Promise<Cfg | null>>(), cfgs = new Map<string, Cfg>();
  const read = (id: string) => {
    if (!seen.has(id)) seen.set(id, opt<Cfg>(`/nodes/${g.node}/${g.type}/${id}/config`).then((c) => { if (c) cfgs.set(id, c); return c; }));
    return seen.get(id)!;
  };
  const as = places(kindOf(g), key);
  openForm({
    title: `Give ${key} of ${who(g)} to another ${word(g)}`, ok: 'Give disk',
    intro: `${volume(r.raw)} moves with its data${key.startsWith('unused') ? '' : ' and settings'}. ${who(g)} no longer has it then.`,
    warn: bootsFrom(r.cfg, key) ? `${who(g)} starts from this disk, so its system may not start without it.` : undefined,
    fields: [
      { k: 'target', label: 'To', type: 'select', req: true, def: String(others[0].vmid), options: others.map((x): Opt => [String(x.vmid), `${dotChar(statusOf(x))} ${x.name ?? x.vmid} (${x.vmid})`]), help: `${ct ? 'Containers' : 'VMs'} on ${g.node}`,
        // before 9.3 Proxmox took the volume away and then failed to attach it
        check: (x) => (ct && cfgs.has(x) && isProtected(cfgs.get(x)!) ? 'It is protected. Turn protection off in its Options first.' : undefined) },
      ...slotFields(as, r.raw, (id) => cfgs.get(id), async (v) => (v.target && (await read(v.target)) ? as : [])),
    ],
    submit: async (v) => {
      const c = cfgs.get(v.target)!;
      const to = slot(c, v.as, v.n);
      await run(g, `Giving ${key} away didn't finish`, clean({ [ct ? 'volume' : 'disk']: key, 'target-vmid': v.target, [ct ? 'target-volume' : 'target-disk']: to, digest: r.cfg.digest, 'target-digest': c.digest }));
    },
  });
}

export async function attachUnused(g: G, key: string): Promise<void> {
  const ct = g.type === 'lxc';
  const r = await ready('attach', g, key, `Can't attach ${key} now`);
  if (!r) return;
  const as: Opt[] = ct ? [['mp', 'mount point']] : places('vm', 'scsi0').filter(([b]) => b !== 'unused');
  openForm({
    title: `Attach ${key} to ${who(g)}`, ok: 'Attach', intro: volume(r.raw),
    fields: [
      ...(ct ? [{ k: 'path', label: 'Path in the container', req: true, wide: true, placeholder: '/mnt/data', check: (x: string) => (!/^\/[^,]+$/.test(x) ? 'A full path, like /mnt/data, without commas.' : mountedAt(r.cfg, x) ? `Something is already mounted there (${mountedAt(r.cfg, x)}).` : undefined) }] : []),
      ...slotFields(as, r.raw, () => r.cfg),
    ],
    submit: (v) => putCfg(g, clean({ [slot(r.cfg, v.as, v.n)]: volume(r.raw) + (ct ? `,mp=${v.path}` : ''), digest: r.cfg.digest })),
  });
}

/** The buttons for the ways a disk can go (from moverules' `ways`). */
export const moveButtons = (g: G, key: string, l: Way[]): [string, string, () => void][] => l.map((w) =>
  w === 'storage' ? ['⇄', 'Move to another storage', () => moveToStorage(g, key)]
    : w === 'guest' ? ['↪', `Give to another ${word(g)}`, () => giveToGuest(g, key)] : ['+', 'Attach', () => attachUnused(g, key)]);
