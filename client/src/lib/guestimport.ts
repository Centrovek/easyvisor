// Make a VM from an OVA (or OVF) file on a storage, or from a VM on an ESXi host
// that was added as a storage. Proxmox reads the source and suggests the settings
// (GET import-metadata); the form lets the person adjust them, and creating the
// VM copies the disks in.
import { poolField } from './poolfield';
import { write } from './api';
import { ask } from './confirm.svelte';
import { nodes, refresh } from './cluster.svelte';
import { openForm, clean, type Field, type Opt, type Vals } from './form.svelte';
import { ask as lookup } from './downloads';
import { myBridges, noCard, nextId, idCheck, volumes } from './creators';
import { formatsOf, keepsFiles, reader, storeOpt } from './diskimages';
import { size } from './format';
import { isEsxiVm, type StoredFile } from './files';

export type Metadata = {
  'create-args': Record<string, string | number>;
  /** Drive to volume; `efidisk0` is only a mark (1) that the VM needs one. */
  disks?: Record<string, string | number | { volid?: string; size?: number }>;
  net?: Record<string, Record<string, string>>;
  warnings?: { type: string; key?: string; value?: string }[];
};
export type Disk = { slot: string; volid: string; size?: number };

const byName = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
/** The disks that can be imported, in the drives Proxmox suggests. Proxmox lists them in any order. */
export const disksOf = (m: Metadata): Disk[] => Object.entries(m.disks ?? {}).flatMap(([slot, d]) => {
  const x = typeof d === 'object' ? d : { volid: String(d) };
  return /^(ide|sata|scsi|virtio)\d+$/.test(slot) && x.volid?.includes(':') ? [{ slot, volid: x.volid, size: x.size }] : [];
}).sort((a, b) => byName(a.slot, b.slot));
const cardsOf = (m: Metadata) => Object.keys(m.net ?? {}).filter((k) => /^net\d+$/.test(k)).sort(byName);

/** Proxmox's warnings in plain words. Unpacking isn't one: the form asks where. */
export function warningText(m: Metadata): string {
  const T: Record<string, string> = {
    'cdrom-image-ignored': 'Its CD image isn\'t imported.',
    'efi-state-lost': 'Its UEFI settings can\'t be copied, so they start fresh; you may have to pick the boot entry again.',
    'guest-is-running': 'The original is still running. Shut it down first.',
    'nvme-unsupported': 'It has NVMe disks, which become SCSI disks.',
    'ovmf-with-lsi-unsupported': 'Its disk controller doesn\'t work with UEFI and is replaced.',
    'serial-port-socket-only': 'Its serial port becomes a console in Proxmox.',
  };
  // a running original can damage the copy, so that comes first
  return (m.warnings ?? []).filter((w) => w.type !== 'ova-needs-extracting').sort((a, b) => Number(b.type === 'guest-is-running') - Number(a.type === 'guest-is-running')).map((w) => T[w.type] ?? `Proxmox warns: ${[w.type, w.key, w.value].filter(Boolean).join(' ')}.`).join(' ');
}

/** A name Proxmox accepts, from whatever the file says. */
export const vmName = (x: unknown) => String(x ?? '').replace(/[^A-Za-z0-9.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 63);

/** The choice "as for the others", for one disk or network card. */
const SAME = '=';
const pick = (own: string | undefined, all: string) => (own === undefined || own === SAME ? all : own);
const isCd = (x: unknown) => /(^|,)media=cdrom(,|$)/.test(String(x));

/** Where each disk goes. With `prep` they move to SATA, which Windows can start from without extra drivers. */
export function placeDisks(m: Metadata, v: Vals): (Disk & { to: string; storage: string })[] {
  const l = disksOf(m).map((d) => ({ ...d, to: d.slot, storage: pick(v[`d_${d.slot}`], v.storage) })).filter((d) => d.storage);
  if (!v.prep) return l;
  const used = new Set([...Object.keys(m['create-args']), ...l.map((d) => d.slot)].filter((k) => k.startsWith('sata')));
  for (const d of l) {
    if (d.slot.startsWith('sata') || d.slot.startsWith('ide')) continue;
    const free = [0, 1, 2, 3, 4, 5].map((i) => `sata${i}`).find((k) => !used.has(k));
    if (!free) throw new Error('A VM can have six SATA drives, and this one needs more. Turn off “Prepare Windows for VirtIO”, or leave some disks out.');
    used.add(free);
    d.to = free;
  }
  return l;
}

/** The API parameters for the new VM. `files`: the storages that keep disks as files, which can have a format. */
export function importParams(m: Metadata, v: Vals, files: Set<string> = new Set()): Record<string, string | number> {
  const args = m['create-args'];
  const p: Record<string, string | number | undefined> = {
    ...args, vmid: v.vmid, name: v.name, cores: v.cores, memory: v.memory, ostype: v.ostype, cpu: v.cpu, scsihw: v.scsihw,
    'import-working-storage': v.work, start: v.start && !v.live ? 1 : undefined, 'live-restore': v.live ? 1 : undefined,
  };
  const disks = placeDisks(m, v);
  if (!disks.length) throw new Error('Pick at least one disk to import.');
  for (const d of disks) p[d.to] = `${d.storage}:0,import-from=${d.volid}${v.fmt && files.has(d.storage) ? `,format=${v.fmt}` : ''}`;
  if (v.prep) {
    // Windows only loads the VirtIO driver at start once it has seen a disk that needs it
    p.scsihw = 'virtio-scsi-single';
    if (!p.scsi0) p.scsi0 = `${v.storage}:1`;
  }
  // no Microsoft keys, or Secure Boot could refuse a system that started fine before
  if (args.bios === 'ovmf') p.efidisk0 = `${v.storage}:1,efitype=4m,pre-enrolled-keys=0`;
  const gone: string[] = [];
  for (const k of cardsOf(m)) {
    const n = m.net![k], bridge = pick(v[`b_${k}`], v.bridge), mac = v.newmac ? '' : n.macaddr;
    if (bridge) p[k] = `${v[`m_${k}`] || n.model || 'e1000'}${mac ? '=' + mac : ''},bridge=${bridge}`; else gone.push(k);
  }
  if (v.iso) {
    const cd = Object.keys(p).find((k) => /^(ide|sata|scsi)\d+$/.test(k) && isCd(p[k])) ?? ['ide2', 'ide0', 'ide1', 'ide3'].find((k) => !(k in p));
    if (!cd) throw new Error('The VM has no free slot for a CD drive.');
    p[cd] = `${v.iso},media=cdrom`;
  }
  // Proxmox refuses a boot order with a drive that isn't there, and would start from the empty disk `prep` adds
  const moved = new Map(disksOf(m).map((d) => [d.slot, disks.find((x) => x.slot === d.slot)?.to]));
  const was = /^order=(.+)$/.exec(String(args.boot ?? ''))?.[1].split(/[;,]/);
  const order = was?.flatMap((k) => (moved.has(k) ? moved.get(k) ?? [] : gone.includes(k) ? [] : k));
  if (order?.length) p.boot = `order=${order.join(';')}`;
  else if (was || v.prep) p.boot = `order=${disks[0].to}`;
  return clean(p);
}

/** Storages an OVA can be unpacked on: folders that take VM disks. The file's own storage first, as Proxmox does by default. */
export const workStorages = (l: any[], own: string): Opt[] => l
  .filter((s) => s.active && ['dir', 'nfs', 'cifs', 'btrfs'].includes(s.type))
  .sort((a, b) => Number(b.storage === own) - Number(a.storage === own))
  .map((s) => [s.storage, `${s.storage} · ${Math.round((s.avail ?? 0) / 1e9)} GB free`]);

const OS: Opt[] = [['l26', 'Linux'], ['win11', 'Windows 11 / Server 2022+'], ['win10', 'Windows 10 / Server 2016+'], ['win8', 'Windows 8 / Server 2012'], ['win7', 'Windows 7 / Server 2008 R2'], ['other', 'Other']];
const whole = (min: number, max = 1e9) => (x: string) => (/^\d+$/.test(x) && +x >= min && +x <= max ? undefined : `A whole number from ${min}.`);

const MODELS: Opt[] = [['virtio', 'VirtIO (fastest, needs its driver)'], ['e1000', 'Intel E1000'], ['e1000e', 'Intel E1000E'], ['vmxnet3', 'VMware vmxnet3'], ['rtl8139', 'Realtek RTL8139']];

/** Open the form that makes a VM from an OVA or from a VM on an ESXi host. `on`: the nodes that can read it. */
export async function importGuest(f: StoredFile, on: string[], done: () => void): Promise<void> {
  const file = f.volid.split('/').pop()!, esxi = isEsxiVm(f);
  const no = (body: string) => ask({ level: 'block', title: `Can't make a VM from ${file}`, body });
  let m: Metadata;
  // unlike other calls, this one wants the volume without the storage's name in front
  const volume = f.volid.slice(f.volid.indexOf(':') + 1);
  try { m = await lookup<Metadata>(`/nodes/${f.node}/storage/${encodeURIComponent(f.storage)}/import-metadata?volume=${encodeURIComponent(volume)}`); }
  catch (e) { await no(e instanceof Error ? e.message : String(e)); return; }
  const args = m['create-args'], disks = disksOf(m), cards = cardsOf(m);
  if (!disks.length) { await no('Proxmox found no disks in it.'); return; }
  const up = new Set(nodes().filter((n) => n.status === 'online').map((n) => n.node));
  const where = on.filter((n) => up.has(n));
  if (!where.length) where.push(f.node);
  const unpack = !!m.warnings?.some((w) => w.type === 'ova-needs-extracting');

  const { disks: storages } = reader();
  const total = disks.every((d) => d.size) ? ` (${size(disks.reduce((a, d) => a + d.size!, 0))})` : '';
  const os = String(args.ostype ?? 'l26');
  const isWin = (v: Vals) => String(v.ostype).startsWith('w');
  const facts = warningText(m);
  const nets = new Map<string, Promise<Opt[]>>();
  const nics = (node: string) => { if (!nets.has(node)) nets.set(node, myBridges(node)); return nets.get(node)!; };
  const isos = new Map<string, Promise<Opt[]>>();
  const discs = (node: string) => { if (!isos.has(node)) isos.set(node, volumes(node, 'iso')); return isos.get(node)!; };

  openForm({
    title: esxi ? `Import ${args.name ?? file.replace(/\.vmx$/, '')} from ${f.storage}` : `Create a VM from ${file}`,
    intro: `${disks.length} disk${disks.length === 1 ? '' : 's'}${total} and ${cards.length || 'no'} network card${cards.length === 1 ? '' : 's'}. ${esxi ? 'The VM on the ESXi host isn\'t changed. Shut it down there first, or the copy may be damaged.' : 'The file stays where it is.'}`,
    warn: (v) => [facts, v.live && 'With live import, if the copying fails, everything the VM wrote since it started is lost.',
      v.prep && 'Once it runs: install the VirtIO drivers, shut it down, remove the small empty disk, then detach the SATA disks and attach them again as SCSI.'].filter(Boolean).join(' ') || undefined,
    ok: esxi ? 'Import' : 'Create VM', long: true,
    fields: [
      { k: 'name', label: 'Name', req: true, def: vmName(args.name ?? file.replace(/\.(ov[af]|vmx)$/, '')), check: (x) => (/^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(x) ? undefined : 'Letters, digits, - and . only.') },
      { k: 'node', label: 'Node', type: 'select', def: f.node, options: where.map((n) => [n, n] as Opt) },
      { k: 'ostype', label: 'Operating system', type: 'select', def: os, options: OS.some(([x]) => x === os) ? OS : [[os, os], ...OS] },
      { k: 'cores', label: Number(args.sockets) > 1 ? `CPU cores in each of ${args.sockets} sockets` : 'CPU cores', def: String(args.cores ?? 1), check: whole(1, 8192) },
      { k: 'memory', label: 'Memory', unit: 'MB', def: String(args.memory ?? 2048), check: whole(16) },
      { k: 'storage', label: 'Disk storage', type: 'select', req: true, options: async (v) => (await storages(v.node)).map(storeOpt) },
      { k: 'work', label: 'Unpack on', type: 'select', req: true, show: () => unpack, options: async (v) => workStorages(await storages(v.node), f.storage), help: 'Needs room for a disk while it is copied. Only folder storages that take VM disks can do this' },
      { k: 'bridge', label: 'Network', type: 'select', show: () => cards.length > 0, def: async () => (await nics(f.node))[0]?.[0] ?? '', options: async (v) => [...(await nics(v.node)), noCard('')] },
      { k: 'prep', label: 'Prepare Windows for VirtIO', type: 'check', def: os.startsWith('w') && args.bios === 'ovmf' ? '1' : '', show: isWin, help: 'Connects its disks by SATA so it starts without extra drivers, and adds a small empty disk so Windows can load the faster ones' },
      ...(esxi ? [{ k: 'live', label: 'Live import: start it now and copy while it runs', type: 'check', help: 'Less downtime, but slow at first. Needs a fast, reliable network to the ESXi host' } as Field] : []),
      { k: 'start', label: 'Start it when created', type: 'check', show: (v) => !v.live },
      ...(disks.length > 1 ? disks.map((d): Field => ({
        k: `d_${d.slot}`, label: `Disk ${d.slot}${d.size ? ` (${size(d.size)})` : ''}`, type: 'select', def: SAME, more: true,
        options: async (v) => [[SAME, 'on the storage above'], ...(await storages(v.node)).map(storeOpt), ['', 'don\'t import']], help: d.volid.split('/').pop(),
      })) : []),
      ...cards.flatMap((k): Field[] => [
        ...(cards.length > 1 ? [{ k: `b_${k}`, label: `Network of ${k}`, type: 'select', def: SAME, more: true, options: async (v) => [[SAME, 'as chosen above'], ...(await nics(v.node)), ['', 'leave this card out']] } as Field] : []),
        { k: `m_${k}`, label: `Type of ${k}`, type: 'select', def: '', more: true, options: [['', `as it was (${m.net![k].model ?? 'e1000'})`], ...MODELS.filter(([x]) => x !== (m.net![k].model ?? 'e1000'))] },
      ]),
      ...(cards.some((k) => m.net![k].macaddr) ? [{ k: 'newmac', label: 'Give the network cards new hardware (MAC) addresses', type: 'check', more: true, help: 'Needed if the original will run on the same network too' } as Field] : []),
      { k: 'fmt', label: 'Disk format', type: 'select', more: true, options: async (v) => formatsOf((await storages(v.node)).find((s) => s.storage === v.storage)) },
      { k: 'iso', label: 'ISO in its CD drive', type: 'select', more: true, options: async (v) => [['', 'none'], ...(await discs(v.node))], help: 'For example the VirtIO drivers for Windows' },
      poolField(),
      { k: 'vmid', label: 'Guest ID', def: nextId, check: idCheck, req: true, more: true },
      { k: 'cpu', label: 'CPU type', type: 'select', options: [['x86-64-v2-AES', 'x86-64-v2-AES (migrates anywhere)'], ['host', 'host (fastest, same CPUs only)'], ['x86-64-v3', 'x86-64-v3']], more: true },
      { k: 'scsihw', label: 'Disk controller', type: 'select', show: (v) => !v.prep, def: String(args.scsihw ?? (args.bios === 'ovmf' ? 'pvscsi' : 'lsi')), options: [['lsi', 'LSI 53C895A'], ['pvscsi', 'VMware PVSCSI'], ['virtio-scsi-single', 'VirtIO SCSI (fastest)'], ['virtio-scsi-pci', 'VirtIO SCSI, shared'], ['lsi53c810', 'LSI 53C810'], ['megasas', 'MegaRAID SAS']], help: 'VirtIO needs its driver in the system already', more: true },
    ],
    submit: async (v) => {
      const files = new Set((await storages(v.node)).filter(keepsFiles).map((s) => s.storage as string));
      return { node: v.node, upid: await write<string>('POST', `/nodes/${v.node}/qemu`, { ...importParams(m, v, files), ...(v.pool ? { pool: v.pool } : {}) }) };
    },
    done: () => { refresh(); done(); },
  });
}
