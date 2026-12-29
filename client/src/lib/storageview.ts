// How storage is described everywhere: what each kind is in plain words, what
// it may hold, where there is room, what is wrong with it, and which space on
// a node no storage uses. Pure, so it can be tested.
import { short, usedFor, type Disk, type Stacks } from './diskrules';
import { pct } from './format';
import { holdsOf } from './storagetypes';

type Row = Record<string, any>;

/** The name of each kind, and what it is. */
export const KINDS: Record<string, [name: string, what: string]> = {
  rbd: ['Ceph RBD', 'Ceph, for guest disks'], cephfs: ['CephFS', 'Ceph, for files'],
  nfs: ['NFS', 'network share'], cifs: ['SMB/CIFS', 'network share'], glusterfs: ['GlusterFS', 'network share'],
  pbs: ['Proxmox Backup Server', 'backups only'],
  dir: ['Folder', 'files on a disk'], btrfs: ['Btrfs', 'files on a disk'],
  lvm: ['LVM', 'disk space, taken in full'], lvmthin: ['LVM-thin', 'disk space, used as it fills'], zfspool: ['ZFS', 'disk pool'],
  iscsi: ['iSCSI', 'disks from a SAN'], iscsidirect: ['iSCSI', 'disks from a SAN'], nvmeof: ['NVMe over TCP', 'disks from a SAN'], zfs: ['ZFS over iSCSI', 'disks from a storage server'],
  esxi: ['VMware ESXi', 'VMs to import'],
};
export const kindName = (type: unknown) => KINDS[String(type)]?.[0] ?? String(type ?? '');
export const kindWhat = (type: unknown) => KINDS[String(type)]?.[1] ?? '';

export const CONTENT: Record<string, string> = { images: 'Disks', rootdir: 'Containers', iso: 'ISOs', vztmpl: 'Templates', backup: 'Backups', snippets: 'Snippets', import: 'Imports' };
const ORDER = Object.keys(CONTENT);
/** What a storage holds, always in the same order: Proxmox lists it in a different one each time. */
export const contents = (c: unknown) => String(c ?? '').split(',').filter((x) => x && x !== 'none').sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));

const NETWORK = ['rbd', 'cephfs', 'nfs', 'cifs', 'pbs', 'glusterfs', 'iscsi', 'iscsidirect', 'nvmeof', 'zfs', 'esxi'];
export const isShared = (c: Row) => !!(c.shared || NETWORK.includes(c.type));
/** Whether a storage's settings let a node use it. */
export const allows = (c: Row, node: string) => !c.disable && (!c.nodes || String(c.nodes).split(',').includes(node));

// ---- room for each use -------------------------------------------------------------------

export type Use = 'guests' | 'backup' | 'files';
export const USES: [Use, string[]][] = [['guests', ['images', 'rootdir']], ['backup', ['backup']], ['files', ['iso', 'vztmpl']]];
/** One storage as it can be used now. */
export type Store = { storage: string; type: string; content: string; used: number; total: number; free: number; up: boolean };
/** For each use, the storages that take it and answer now, the one with the most room first. */
export function room(stores: Store[]): { use: Use; on: Store[] }[] {
  return USES.map(([use, kinds]) => ({
    use,
    on: stores.filter((s) => s.up && s.total > 0 && contents(s.content).some((c) => kinds.includes(c))).sort((a, b) => b.free - a.free || a.storage.localeCompare(b.storage)),
  }));
}

/** One name for a storage in the cluster's list or a node's: a shared one is the same everywhere. */
export const storeKey = (r: Row, node = r.node) => (r.shared ? String(r.storage) : `${r.storage}@${node}`);
/** The fewest nodes that together know every storage in the cluster's list that answers. */
export function whoToAsk(rows: Row[]): string[] {
  const ok = rows.filter((r) => r.status === 'available' && r.node);
  const on = new Set(ok.filter((r) => !r.shared).map((r) => String(r.node))), done = new Set(ok.filter((r) => on.has(r.node)).map((r) => storeKey(r)));
  for (const r of ok) if (!done.has(storeKey(r))) { on.add(String(r.node)); for (const x of ok) if (x.node === r.node) done.add(storeKey(x)); }
  return [...on].sort();
}
/** What each storage in a node's list keeps back: neither used nor free to write to. */
export const keptBack = (list: Row[], node: string): Record<string, number> =>
  Object.fromEntries(list.filter((s) => s.active && s.total && s.avail != null).map((s) => [storeKey(s, node), Math.max(0, s.total - (s.used ?? 0) - s.avail)]));

// ---- what is wrong -------------------------------------------------------------------------

export const FULL = 85, VERY_FULL = 95;
export type Trouble = { sev: 'w' | 'b' } & ({ is: 'full'; pct: number } | { is: 'away'; nodes: string[]; all: boolean } | { is: 'promised'; pct: number });
/** `lost`: nodes that should reach it and don't. `reach`: how many do. */
export function troubles(s: { used: number; total: number; promised?: number; lost: string[]; reach: number }): Trouble[] {
  const out: Trouble[] = [];
  if (s.lost.length) out.push({ sev: s.reach ? 'w' : 'b', is: 'away', nodes: s.lost, all: !s.reach });
  const p = pct(s.used, s.total);
  if (s.reach && p >= FULL) out.push({ sev: p >= VERY_FULL ? 'b' : 'w', is: 'full', pct: p });
  const q = pct(s.promised ?? 0, s.total);
  if (s.reach && q > 100) out.push({ sev: 'w', is: 'promised', pct: q });
  return out;
}
/** How long a node may take after it started before its storage is expected to answer. */
const SETTLE = 300;
/** Online nodes whose storage doesn't answer, from the cluster's list of resources. A node that just started gets some time. */
export function away(rows: Row[], nodes: Row[]): string[] {
  const awake = new Set(nodes.filter((n) => n.status === 'online' && (n.uptime ?? 0) > SETTLE).map((n) => n.node));
  return rows.filter((r) => r.status !== 'available' && awake.has(r.node)).map((r) => String(r.node)).sort();
}
/** Storages in the cluster's list, a shared one once, with how full they are. The fullest first. */
export function fullest(rows: Row[], nodes: Row[]): { storage: string; type: string; node?: string; /** the row the figures are from */ row?: Row; used: number; total: number; lost: string[]; up: boolean }[] {
  const by = new Map<string, Row[]>();
  for (const r of rows) { const k = r.shared ? r.storage : `${r.storage}@${r.node}`; by.set(k, [...(by.get(k) ?? []), r]); }
  return [...by.values()].map((l) => {
    const a = l.find((r) => r.status === 'available');
    return { storage: String(l[0].storage), type: String(l[0].plugintype ?? ''), node: l[0].shared ? undefined : l[0].node, row: a, used: a?.disk ?? 0, total: a?.maxdisk ?? 0, lost: away(l, nodes), up: !!a };
  }).filter((s) => s.total > 0 || s.lost.length).sort((a, b) => Number(b.lost.length > 0 && !b.up) - Number(a.lost.length > 0 && !a.up) || pct(b.used, b.total) - pct(a.used, a.total) || a.storage.localeCompare(b.storage) || String(a.node).localeCompare(String(b.node)));
}

// ---- space no storage uses -------------------------------------------------------------------

export type Stack = { kind: 'zfs' | 'lvm' | 'lvmthin' | 'directory'; name: string; vg?: string; path?: string };
/** Whether a storage keeps its data on this. */
export function sitsOn(s: Stack, c: Row): boolean {
  if (s.kind === 'zfs') return c.type === 'zfspool' && (c.pool === s.name || String(c.pool).startsWith(s.name + '/'));
  if (s.kind === 'lvm') return (c.type === 'lvm' || c.type === 'lvmthin') && c.vgname === s.name;
  if (s.kind === 'lvmthin') return c.type === 'lvmthin' && c.vgname === s.vg && c.thinpool === s.name;
  return !!s.path && (c.type === 'dir' || c.type === 'btrfs') && (c.path === s.path || String(c.path).startsWith(s.path + '/'));
}
/** The storages of a node that keep their data on this, also ones that are turned off. A folder in a ZFS pool's own mount counts too. */
export const usersOf = (s: Stack, cfgs: Row[], node: string): Row[] =>
  cfgs.filter((c) => (!c.nodes || String(c.nodes).split(',').includes(node)) && (sitsOn(s, c) || (s.kind === 'zfs' && c.type === 'dir' && (c.path === '/' + s.name || String(c.path).startsWith(`/${s.name}/`)))));

/** The Ceph OSDs a volume group was made for, such as "Ceph osd.1"; '' when it isn't Ceph's. */
export const cephOf = (vg: { name: string; on: string[] }, disks: Disk[]): string => {
  if (!vg.name.startsWith('ceph-')) return '';
  const all = disks.flatMap((d): Row[] => [d, ...d.parts]);
  return vg.on.map((dev) => usedFor(all.find((d) => d.devpath === dev) ?? {})).filter((u) => u.startsWith('Ceph')).join(', ') || 'Ceph';
};

export type Spare = { key: string; what: 'disk' | 'thin' | 'zfs' | 'vg' | 'folder'; name: string; /** the disk's model, or the volume group */ of: string; free: number; path?: string };
/** Less than this left in a volume group is what Proxmox keeps back for snapshots, not space worth offering. */
const MIN_VG = 20e9;
export const isEmpty = (d: Disk) => !usedFor(d) && !d.parts.length && !d.mounted && Number(d.size) > 0;
/** Disks, pools and volume groups with room that no storage of this node uses. */
export function spareSpace(disks: Disk[], s: Stacks, cfgs: Row[], node: string): Spare[] {
  const free = (x: Stack) => !usersOf(x, cfgs, node).length;
  return [
    ...disks.filter(isEmpty).map((d): Spare => ({ key: `disk ${d.serial && d.serial !== 'unknown' ? d.serial : d.devpath}`, what: 'disk', name: short(d.devpath), of: String(d.model && d.model !== 'unknown' ? d.model : ''), free: Number(d.size), path: d.devpath })),
    ...(s.pools ?? []).filter((p) => free({ kind: 'zfs', name: p.name })).map((p): Spare => ({ key: `zfs ${p.name}`, what: 'zfs', name: p.name, of: '', free: Math.max(0, p.size - p.alloc) })),
    ...(s.thin ?? []).filter((t) => free({ kind: 'lvmthin', name: t.lv, vg: t.vg })).map((t): Spare => ({ key: `thin ${t.vg}/${t.lv}`, what: 'thin', name: t.lv, of: t.vg, free: Math.max(0, t.lv_size - (t.used ?? 0)) })),
    ...(s.vgs ?? []).filter((g) => !g.name.startsWith('ceph-') && g.free >= MIN_VG && !cfgs.some((c) => c.type === 'lvm' && c.vgname === g.name && (!c.nodes || String(c.nodes).split(',').includes(node)))).map((g): Spare => ({ key: `vg ${g.name}`, what: 'vg', name: g.name, of: '', free: g.free })),
    ...(s.dirs ?? []).filter((d) => d.path && free({ kind: 'directory', name: '', path: String(d.path) })).map((d): Spare => ({ key: `folder ${d.path}`, what: 'folder', name: String(d.path), of: '', free: 0, path: String(d.path) })),
  ].sort((a, b) => b.free - a.free);
}

// ---- which kind to suggest ---------------------------------------------------------------------

export type Place = 'share' | 'pbs' | 'ceph' | 'disk' | 'made' | 'san';
export type Advice = { type: string; /** content types, as Proxmox writes them */ content: string; why: string; /** something to know before choosing it */ but?: string; /** made on an empty disk of a node */ disk?: string };
const FOR: Record<Use, string[]> = { guests: ['images', 'rootdir'], backup: ['backup'], files: ['iso', 'vztmpl'] };
/** The content types for these uses, as far as a kind can hold them. */
export const contentFor = (uses: Use[], type: string) => uses.flatMap((u) => FOR[u]).filter((c) => holdsOf(type).includes(c)).join(',');

/** Which places make sense for these uses. */
export function placesFor(uses: Use[], ceph: boolean, node?: string): Place[] {
  if (node) return ['made', 'disk'];
  return [...(uses.includes('backup') ? ['pbs' as const] : []), 'share', ...(ceph ? ['ceph' as const] : []), 'disk', 'made', ...(uses.includes('guests') ? ['san' as const] : [])];
}

/** Kinds of storage for what will be kept and where it is, the best one first. `empty`: how many empty disks the node has. */
export function suggest(uses: Use[], place: Place, empty = 1): Advice[] {
  const guests = uses.includes('guests'), files = uses.includes('files') || uses.includes('backup'), backup = uses.includes('backup');
  const a = (type: string, why: string, but?: string, u: Use[] = uses): Advice => ({ type, content: contentFor(u, type), why, but });
  const rest = uses.filter((u) => u !== 'guests');
  const near = backup ? 'Backups here are lost together with the node. Keep a copy somewhere else too.' : undefined;
  if (place === 'share') {
    const slow = guests ? 'Guest disks are only as fast as the network, and stop working when the server is off.' : undefined;
    return [a('nfs', 'Works with Linux servers and nearly every NAS.', slow), a('cifs', 'For a Windows share, or a NAS that has no NFS.', slow)];
  }
  if (place === 'pbs') return backup ? [a('pbs', 'Stores only what changed since the last backup, and can check and encrypt backups.', uses.length > 1 ? 'It holds only backups. Add another storage for the rest.' : undefined, ['backup'])] : [];
  if (place === 'ceph') return [
    ...(guests ? [a('rbd', 'Every node reaches the disks, so guests can move without copying them.', rest.length ? 'It holds only guest disks. Add CephFS for the rest.' : undefined, ['guests'])] : []),
    ...(files ? [a('cephfs', 'A shared folder on every node. It needs a CephFS, made on the Ceph page.', backup ? 'Backups in the same Ceph as the guests are lost together with them. Keep a copy somewhere else too.' : undefined, rest)] : []),
  ];
  if (place === 'disk') {
    const only = files ? 'It holds only guest disks. Set up another disk as a folder for the rest.' : undefined;
    const zfs: Advice = { ...a('zfspool', empty > 1 ? 'Can keep the same data on two or more disks, so one may fail. Can copy guests to other nodes.' : 'Has snapshots, and can copy guests to other nodes. Uses more memory.', only, ['guests']), disk: 'zfs' };
    const thin: Advice = { ...a('lvmthin', 'Has snapshots, and uses space only as it is written. Light on memory.', only, ['guests']), disk: 'lvmthin' };
    return [...(guests ? (empty > 1 ? [zfs, thin] : [thin, zfs]) : []), ...(files ? [{ ...a('dir', 'A disk with a file system, for any kind of file.', near), disk: 'directory' }] : [])];
  }
  if (place === 'made') {
    const only = files ? 'It holds only guest disks. Use a folder for the rest.' : undefined;
    return [
      ...(guests ? [a('lvmthin', 'For an LVM-thin pool, such as the one Proxmox makes on its own disk.', only, ['guests']), a('zfspool', 'For a ZFS pool, or a dataset in one.', only, ['guests']), a('lvm', 'For a volume group with free space.', only, ['guests'])] : []),
      a('dir', 'For a folder, such as a disk you mounted yourself.', near), a('btrfs', 'For a folder on a Btrfs file system.', near),
    ];
  }
  return guests ? [
    { type: 'iscsi', content: 'none', why: 'First connect to the SAN. Then add an LVM storage on the disk it offers.' },
    { type: 'nvmeof', content: 'none', why: 'The same over NVMe, which is faster. Needs Proxmox VE 9.3.' },
    { type: 'lvm', content: 'images,rootdir', why: 'When the SAN is already connected: splits its disk into many guest disks, for all nodes.' },
    a('zfs', 'For a storage server with ZFS that makes one disk per guest disk.', undefined, ['guests']),
  ] : [];
}
