// Single disk images (qcow2, raw, vmdk) kept on a storage as imports: finding
// them, and the fields and drive settings for copying one into a VM. The forms
// that use these are in creators.ts; adding the files is in downloads.ts.
import { opt } from './api';
import type { Field, Opt, Vals } from './form.svelte';

/** A file that is one disk, as opposed to an OVA or an ESXi host's VM. */
export const isImage = (volid: string) => /\.(qcow2|raw|vmdk)$/.test(volid);

/** Reads each node's storages and images once, because a form asks for its choices on every change. */
export function reader() {
  const seen = new Map<string, Promise<any[]>>();
  const once = (path: string) => { if (!seen.has(path)) seen.set(path, opt<any[]>(path).then((l) => l ?? [])); return seen.get(path)!; };
  /** The storages a node can put VM disks on. */
  const disks = async (node: string): Promise<any[]> => (node ? (await once(`/nodes/${node}/storage?content=images&enabled=1`)).filter((s) => s.active) : []);
  /** The disk images a node can read. An ESXi host is left out: it lists VMs, and slowly. */
  const images = async (node: string): Promise<Opt[]> => {
    if (!node) return [];
    const st = (await once(`/nodes/${node}/storage?content=import&enabled=1`)).filter((s) => s.active && s.type !== 'esxi');
    const l = await Promise.all(st.map((s) => once(`/nodes/${node}/storage/${encodeURIComponent(s.storage)}/content?content=import`)));
    return l.flat().filter((f) => isImage(f.volid)).map((f): Opt => [f.volid, `${f.volid.split('/').pop()} · ${f.volid.split(':')[0]}`]);
  };
  return { disks, images };
}
export type Reader = ReturnType<typeof reader>;

export const storeOpt = (s: any): Opt => [s.storage, `${s.storage} · ${s.avail ? Math.round(s.avail / 1e9) + ' GB free' : s.type}`];

/** Storages that keep disks as files, and so have a choice of format. */
const AS_FILES = ['dir', 'nfs', 'cifs', 'btrfs'];
export const keepsFiles = (s: any) => AS_FILES.includes(s?.type);
const FORMATS: Opt[] = [['', 'the storage\'s usual one'], ['qcow2', 'qcow2 (snapshots)'], ['raw', 'raw (fastest)'], ['vmdk', 'vmdk']];
/** The formats a storage offers; only the usual one unless it keeps disks as files. */
export const formatsOf = (s: any): Opt[] => (keepsFiles(s) ? FORMATS : FORMATS.slice(0, 1));

/** How the VM sees the disk, and how many of each a VM can have. */
const BUS: Record<string, number> = { scsi: 31, virtio: 16, sata: 6, ide: 4 };
const BUSES: Opt[] = [['scsi', 'VirtIO SCSI (the usual one)'], ['virtio', 'VirtIO Block'], ['sata', 'SATA (no extra drivers needed)'], ['ide', 'IDE (old systems)']];

/** The first drive of this kind the VM doesn't have yet. */
export function freeDrive(cfg: Record<string, unknown>, bus: string): string {
  for (let i = 0; i < (BUS[bus] ?? 0); i++) if (!(bus + i in cfg)) return bus + i;
  throw new Error(`The VM has no free ${bus.toUpperCase()} slot.`);
}

/** The setting that makes a new disk from an image. It gets the image's size, so there's none to give. */
export const importDrive = (v: Vals): string => [
  `${v.storage}:0`, `import-from=${v.image}`, v.fmt && `format=${v.fmt}`,
  (v.bus === 'scsi' || v.bus === 'virtio') && 'iothread=1', 'discard=on',
].filter(Boolean).join(',');

/** The image, the kind of drive and the format. `first`: an image already chosen, for the nodes that can read it. */
export function imageFields(r: Reader, nodeOf: (v: Vals) => string, show: (v: Vals) => boolean, first?: { volid: string; nodes: string[] }): { image: Field; bus: Field; fmt: Field } {
  return {
    image: {
      k: 'image', label: 'Disk image', type: 'select', req: true, wide: true, show, help: 'It is copied, so the file stays. Add images on a storage’s Contents page',
      options: async (v) => {
        if (!show(v)) return [];
        const node = nodeOf(v);
        const l = await r.images(node);
        return first && (!node || first.nodes.includes(node)) ? [[first.volid, first.volid.split('/').pop()!], ...l.filter(([x]) => x !== first.volid)] : l;
      },
    },
    bus: { k: 'bus', label: 'Connect it as', type: 'select', show, options: BUSES, help: 'Windows without VirtIO drivers only starts from SATA or IDE' },
    fmt: { k: 'fmt', label: 'Disk format', type: 'select', more: true, show, options: async (v) => formatsOf((await r.disks(nodeOf(v))).find((s) => s.storage === v.storage)) },
  };
}
