// The rules for moving a guest's disks (lib/move.ts), without any API calls:
// which disks Proxmox moves to another storage, which it gives to another
// guest, and what stands in the way.
import type { Kind } from './guest.svelte';
import { bus, flag, isBind, parse, prop } from './devices';

export type Way = 'storage' | 'guest' | 'attach';

/** The volume of a disk's setting: "local-lvm:vm-100-disk-0". */
export const volume = (raw: unknown) => { const p = parse(raw); return prop(p, '') || prop(p, 'file') || prop(p, 'volume'); };
export const storageOf = (raw: unknown) => volume(raw).split(':')[0];
/** The file format of a VM disk; only file storages have others than raw. */
export const formatOf = (raw: unknown) => prop(parse(raw), 'format') || /\.(qcow2|vmdk)$/.exec(volume(raw))?.[1] || 'raw';
const isUnused = (key: string) => bus(key) === 'unused';

/** What can be done with a disk at all, whatever state the guest is in. */
export function ways(kind: Kind, key: string, raw: string): Way[] {
  if (isBind(raw)) return []; // a folder, device or physical disk of the node
  if (isUnused(key)) return ['attach', 'guest'];
  if (kind === 'ct') return key === 'rootfs' ? ['storage'] : /^mp\d+$/.test(key) ? ['storage', 'guest'] : [];
  if (/^(efidisk|tpmstate)\d+$/.test(key)) return ['storage'];
  return /^(scsi|virtio|sata|ide)\d+$/.test(key) && !/media=cdrom|cloudinit/.test(raw) ? ['storage', 'guest'] : [];
}

/** Why it can't be done right now, or nothing. */
export function obstacle(way: Way, kind: Kind, key: string, s: { name: string; running: boolean; waiting: boolean; inSnapshot: boolean; template: boolean }): string | undefined {
  if (s.waiting) return `This disk has a change waiting for a restart. Restart ${s.name} or revert the change first.`;
  if (way === 'storage' && s.running) {
    if (kind === 'ct') return "Proxmox can't move the disks of a running container. Shut it down first.";
    if (key.startsWith('tpmstate')) return "Proxmox can't move the TPM of a running VM. Shut it down first.";
  }
  if (way !== 'guest') return;
  if (s.template) return "A template's disks can't go to another guest.";
  if (s.running && !isUnused(key)) return `Shut ${s.name} down first. A disk can only change hands while it isn't in use.`;
  if (s.inSnapshot) return 'A snapshot uses this disk, so it has to stay. Delete the snapshots that include it first.';
}

// ---- where it goes in a guest ----------------------------------------------------

export const SLOTS: Record<string, number> = { scsi: 31, virtio: 16, sata: 6, ide: 4, mp: 256, unused: 256 };
const SLOT_NAMES: Record<string, string> = { scsi: 'SCSI disk', virtio: 'VirtIO disk', sata: 'SATA disk', ide: 'IDE disk', mp: 'mount point', unused: 'unused disk, not attached yet' };

/** The next free place of a kind, or '' if all are taken. */
export function freeSlot(cfg: Record<string, unknown>, b: string): string {
  for (let i = 0; i < SLOTS[b]; i++) if (!(b + i in cfg)) return b + i;
  return '';
}

/** What a disk can become in the guest that gets it, the way it is attached now first. */
export function places(kind: Kind, key: string): [string, string][] {
  const from = bus(key);
  // Proxmox doesn't turn a container's unused volume into a mount point on the way
  const all = kind === 'vm' ? ['scsi', 'virtio', 'sata', 'ide', 'unused'] : from === 'unused' ? ['unused'] : ['mp', 'unused'];
  return all.sort((a, b) => Number(b === from) - Number(a === from)).map((b) => [b, SLOT_NAMES[b]]);
}

const ONLY: [part: string, name: string, buses: string[]][] = [
  ['iothread', 'IO thread', ['scsi', 'virtio']], ['ro', 'read-only', ['scsi', 'virtio']], ['ssd', 'SSD emulation', ['scsi', 'sata', 'ide']],
  ['wwn', 'a WWN', ['scsi', 'sata', 'ide']], ['queues', 'queues', ['scsi']], ['scsiblock', 'SCSI block', ['scsi']], ['product', 'a product name', ['scsi']], ['vendor', 'a vendor name', ['scsi']], ['model', 'a model name', ['ide']],
];
/** Settings that come along but that the new bus doesn't have; Proxmox refuses the move then. */
export const misfits = (raw: string, to: string) => (to === 'unused' ? [] : ONLY.filter(([k, , ok]) => parse(raw).some(([x]) => x === k) && !ok.includes(to)).map(([, n]) => n));

/** Whether the guest starts from this disk. */
export const bootsFrom = (cfg: Record<string, unknown>, key: string) => {
  const order = prop(parse(cfg.boot), 'order');
  return order ? order.split(';').includes(key) : cfg.bootdisk === key;
};
/** Another mount of a container at the same path. */
export const mountedAt = (cfg: Record<string, unknown>, path: string) => Object.entries(cfg).find(([k, v]) => /^mp\d+$/.test(k) && prop(parse(v), 'mp') === path)?.[0];
export const isProtected = (cfg: Record<string, unknown>) => flag([['p', String(cfg.protection ?? '')]], 'p');
/** Whether a snapshot's saved settings use this volume. */
export const uses = (cfg: Record<string, unknown> | null, vol: string) => Object.entries(cfg ?? {}).some(([k, v]) => /^(rootfs|[a-z]+\d+)$/.test(k) && volume(v) === vol);

/** The formats a storage can hold, as newer (`formats`) and older (`format`) Proxmox versions list them. */
export function formatsOf(s: { formats?: { supported?: string[] }; format?: unknown }): string[] {
  const l = s.formats?.supported ?? (Array.isArray(s.format) && s.format[0] && typeof s.format[0] === 'object' ? Object.keys(s.format[0]) : []);
  return ['raw', 'qcow2', 'vmdk'].filter((f) => l.includes(f));
}
