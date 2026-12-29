// What a node's disks are used for, what may be done to each, and how many
// disks a ZFS layout needs. Pure, so it can be tested.
import { size } from './format';

type Row = Record<string, any>;
/** What the node reports about its disks and what is built on them. `null`: it couldn't be read. */
export type Stacks = { vgs: Vg[] | null; thin: Row[] | null; pools: Pool[] | null; dirs: Row[] | null };
export type Vg = { name: string; size: number; free: number; lvs?: number; on: string[] };
/** `on`: the disks as ZFS names them, which can be a device name or an ID. `null`: the pool's details couldn't be read. */
export type Pool = { name: string; size: number; alloc: number; health: string; on: string[] | null };
export type Disk = Row & { devpath: string; parts: Row[] };

export const short = (dev: unknown) => String(dev ?? '').replace(/^\/dev\//, '');
const yes = (x: unknown) => !!x && x !== '0';

/** The flat list from the node, with partitions under their disks. */
export function withParts(list: Row[]): Disk[] {
  const disks = list.filter((d) => !d.parent).map((d) => ({ ...d, parts: [] as Row[] }) as unknown as Disk);
  for (const p of list) if (p.parent) disks.find((d) => d.devpath === p.parent)?.parts.push(p);
  for (const d of disks) d.parts.sort((a, b) => String(a.devpath).localeCompare(String(b.devpath), undefined, { numeric: true }));
  return disks;
}

export function osds(d: Row): string[] {
  if (Array.isArray(d['osdid-list']) && d['osdid-list'].length) return d['osdid-list'].map(String);
  return d.osdid != null && Number(d.osdid) >= 0 ? [String(d.osdid)] : [];
}
/** What one disk or partition is used for, in words; '' if nothing. */
export function usedFor(d: Row): string {
  const o = osds(d);
  if (o.length) return 'Ceph ' + o.map((x) => 'osd.' + x).join(', ');
  if (!d.used || d.used === 'partitions') return '';
  return d.used === 'BIOS boot' || d.used === 'EFI' ? `starts the system (${d.used})` : d.used === 'mounted' ? 'in use (mounted)' : String(d.used);
}

export function readVgs(tree: Row | null): Vg[] | null {
  return tree ? (tree.children ?? []).map((g: Row) => ({ name: g.name, size: g.size, free: g.free, lvs: g.lvcount, on: (g.children ?? []).map((p: Row) => String(p.name)) })) : null;
}
/** The disks at the ends of a pool's tree. dRAID's built-in spares (draid1-0-0) are space on those disks, not disks. */
export function leaves(tree: Row): string[] {
  const out: string[] = [];
  const walk = (n: Row, top: boolean) => { if (n.children?.length) n.children.forEach((c: Row) => walk(c, false)); else if (!top && n.name && !/^draid\d-\d+-\d+$/.test(n.name)) out.push(String(n.name)); };
  walk(tree, true);
  return out;
}
/** A pool's tree as indented text, with the state and errors of each part. */
export function poolText(t: Row): string {
  const out = [`State: ${t.state}`];
  for (const k of ['status', 'action', 'scan', 'errors']) if (t[k]) out.push(`${k[0].toUpperCase()}${k.slice(1)}: ${t[k]}`);
  out.push('');
  const walk = (n: Row, depth: number) => {
    const errs = ['read', 'write', 'cksum'].filter((k) => Number(n[k])).map((k) => `${n[k]} ${k === 'cksum' ? 'checksum' : k} errors`);
    out.push('  '.repeat(depth) + [n.name, n.state, ...errs, n.msg].filter(Boolean).join(' · '));
    (n.children ?? []).forEach((c: Row) => walk(c, depth + 1));
  };
  (t.children ?? []).forEach((c: Row) => walk(c, 0));
  return out.join('\n');
}

/** The whole disk a partition name belongs to: sdb1 is on sdb, nvme0n1p2 on nvme0n1. */
const whole = (n: string) => n.replace(/-part\d+$/, '').replace(/^((?:nvme|mmcblk|nbd|loop|md)\d+(?:n\d+)?)p\d+$/, '$1').replace(/^((?:sd|vd|hd|xvd)[a-z]+)\d+$/, '$1');
/** Whether a name from ZFS means this disk. */
export function isDisk(name: string, d: Row): boolean {
  const n = whole(name.split('/').pop()!);
  const ids = [short(d.devpath), d['by-id-link'] && String(d['by-id-link']).split('/').pop()].filter(Boolean);
  const wwn = d.wwn && d.wwn !== 'unknown' ? String(d.wwn).toLowerCase() : '';
  const serial = d.serial && d.serial !== 'unknown' && String(d.serial).length >= 6 ? String(d.serial) : '';
  return ids.includes(n) || (!!wwn && ['wwn-' + wwn, 'nvme-' + wwn, 'scsi-3' + wwn.replace(/^0x/, '')].includes(n.toLowerCase())) || (!!serial && /^(ata|scsi|nvme|usb|virtio)-/.test(n) && n.endsWith('_' + serial)) || (!!serial && n === 'virtio-' + serial);
}

/** Why this disk (or one partition of it) can't be wiped now, or undefined. */
export function wipeBlock(d: Disk, s: Stacks, all: Disk[], part?: Row): string | undefined {
  const them = part ? [part] : [d, ...d.parts];
  for (const x of them) {
    const o = osds(x);
    if (o.length) return `It is Ceph osd.${o.join(', osd.')}. Take the OSD out and destroy it first, under Datacenter → Ceph.`;
    if (['journals', 'db', 'wal'].some((k) => Number(x[k]) > 0)) return 'A Ceph OSD on another disk keeps its database or journal here.';
    const vg = s.vgs?.find((g) => g.on.includes(x.devpath));
    if (vg) return `It holds volume group ${vg.name}.${/^ceph-/.test(vg.name) ? ' That belongs to a Ceph OSD.' : vg.name === 'pve' ? ' Proxmox itself runs from it.' : ' Remove that first, below the disks.'}`;
    if (yes(x.mounted) || /mounted/i.test(String(x.used ?? ''))) return `${short(x.devpath)} is in use (mounted). If it is a folder storage made here, remove that first, below the disks.`;
    if (/^LVM/i.test(String(x.used ?? '')) && !s.vgs) return "It holds LVM data, and the node's volume groups couldn't be read to see if it is in use.";
    if (/^ZFS/i.test(String(x.used ?? ''))) {
      if (!s.pools) return "It holds ZFS data, and the node's pools couldn't be read to see if it is in use.";
      const mine = s.pools.find((p) => p.on?.some((n) => isDisk(n, d)));
      if (mine) return `It is part of ZFS pool ${mine.name}.${mine.name === 'rpool' ? ' Proxmox itself runs from it.' : ' Remove that first, below the disks.'}`;
      // A disk of a pool that can't be matched to any disk here might be this one.
      const unsure = s.pools.find((p) => !p.on || p.on.some((n) => !all.some((o) => isDisk(n, o))));
      if (unsure) return `It holds ZFS data, and it isn't clear whether it is part of pool ${unsure.name}. If you are sure it isn't, wipe it from the node's shell.`;
    }
  }
  // The small partitions a system starts from look idle; they go with the rest of their disk.
  if (part && ['BIOS boot', 'EFI'].includes(String(part.used)) && wipeBlock(d, s, all)) return `The system on ${short(d.devpath)} starts from this partition, and that disk is in use.`;
}
/** What wiping would lose, a line for each disk or partition that holds something. */
export const holds = (d: Disk, part?: Row): string[] =>
  (part ? [part] : [d, ...d.parts]).map((x) => [x, usedFor(x)] as const).filter(([, u]) => u).map(([x, u]) => `${short(x.devpath)}: ${u}, ${size(x.size)}`);

/** How to take a storage off one node: the nodes it stays on, or null if it can go altogether. */
export function nodesLeft(c: Row, node: string, all: string[]): string[] | null {
  const left = (c.nodes ? String(c.nodes).split(',') : all).filter((n) => n !== node);
  return left.length ? left : null;
}

/** An empty disk without a partition table can be given one. */
export const canInit = (d: Disk) => !yes(d.gpt) && !d.parts.length && !d.used && !osds(d).length;

// ---- ZFS layouts --------------------------------------------------------------------------

export const LAYOUTS: Record<string, { label: string; min: number; parity: number }> = {
  single: { label: 'One disk (no protection)', min: 1, parity: 0 },
  mirror: { label: 'Mirror (the same on every disk)', min: 2, parity: 0 },
  raid10: { label: 'RAID10 (striped mirrors)', min: 4, parity: 1 },
  raidz: { label: 'RAIDZ1 (one disk may fail)', min: 3, parity: 1 },
  raidz2: { label: 'RAIDZ2 (two disks may fail)', min: 4, parity: 2 },
  raidz3: { label: 'RAIDZ3 (three disks may fail)', min: 5, parity: 3 },
  draid: { label: 'dRAID1 (one may fail, for many disks)', min: 3, parity: 1 },
  draid2: { label: 'dRAID2 (two may fail, for many disks)', min: 4, parity: 2 },
  draid3: { label: 'dRAID3 (three may fail, for many disks)', min: 5, parity: 3 },
};
export const isDraid = (l: string) => l.startsWith('draid');

/** What is wrong with this number of disks for this layout, or undefined. */
export function layoutError(l: string, n: number, data = '', spares = ''): string | undefined {
  const L = LAYOUTS[l];
  if (!L) return 'Pick a layout.';
  if (l === 'single' && n !== 1) return n ? 'Pick just one disk, or a layout for more.' : 'Pick a disk.';
  if (n < L.min) return `Needs at least ${L.min} disks; ${n} picked.`;
  if (l === 'raid10' && n % 2) return 'Needs an even number of disks.';
  if (isDraid(l) && (data || spares)) {
    if (!data || !spares) return 'Fill in both the data disks and the spares, or neither.';
    if (+data < 1) return 'Each group needs at least 1 data disk.';
    if (+data + L.parity + +spares > n) return `${data} data + ${L.parity} parity + ${spares} spare needs ${+data + L.parity + +spares} disks; ${n} picked.`;
  }
}
/** Roughly the space a layout gives, from the disks' sizes in the order they are paired. */
export function capacity(l: string, sizes: number[], data = '', spares = ''): number {
  const n = sizes.length, min = Math.min(...sizes);
  if (layoutError(l, n, data, spares)) return 0;
  if (l === 'single' || l === 'mirror') return min;
  if (l === 'raid10') { let t = 0; for (let i = 0; i < n; i += 2) t += Math.min(sizes[i], sizes[i + 1]); return t; }
  const p = LAYOUTS[l].parity;
  if (!isDraid(l)) return (n - p) * min;
  const s = +spares || 0, d = +data || Math.min(n - s - p, 8);
  return ((n - s) * min * d) / (d + p);
}
/** A name ZFS or LVM would refuse, beyond what Proxmox checks for every storage. */
export const poolName = (x: string) => (/^(mirror|raidz|draid|spare|log)/i.test(x) || /^c[0-9]/i.test(x) ? 'ZFS keeps names that start with mirror, raidz, draid, spare, log or c0–c9 for itself.' : undefined);

// ---- SMART --------------------------------------------------------------------------------------

/** SMART details as text: one line per value, or the disk's own report. */
export function smartText(s: Row): string {
  const rows = (s.attributes ?? []) as Row[];
  if (!rows.length) return s.text?.trim() || 'The disk reports no details.';
  return rows.map((a) => `${String(a.name).replace(/_/g, ' ')}: ${a.raw}  (now ${a.value}, worst ${a.worst}, fails at ${a.threshold})${a.fail && a.fail !== '-' ? `  FAILED: ${a.fail}` : ''}`).join('\n');
}
