// USB and PCI devices of a node given to a VM, and device files given to a
// container. A device can be picked by its mapping (Datacenter, Resource
// mappings), which any user with access to the mapping may use, or directly
// from the node's list, which Proxmox allows only root@pam to do.
import { opt } from './api';
import { putCfg, num, type G } from './editors';
import { openForm, clean, type Field, type Opt, type Vals } from './form.svelte';
import { parse, prop, flag } from './devices';
import { target, allFunctions, pciAddress, buildUsb, buildPci, buildDev } from './guestoptions';
import { keep, on, once, isRoot, machineOf } from './optionforms';

const who = (g: G) => g.name ?? String(g.vmid);
const save = async (g: G, cfg: any, key: string, value: string) => (value === String(cfg[key]) ? undefined : putCfg(g, clean({ [key]: value, digest: cfg.digest })));
const mapped = async (kind: 'usb' | 'pci', node: string): Promise<Opt[]> => ((await opt<any[]>(`/cluster/mapping/${kind}?check-node=${encodeURIComponent(node)}`)) ?? [])
  .filter((m) => (m.map ?? []).some((x: string) => prop(parse(x), 'node') === node))
  .map((m) => [`mapping=${m.id}`, `${m.id} (mapping)`]);
/** Show the saved device's own name if the list doesn't have it (unplugged, say). */
const missing = (o: Opt[], cur: string) => (cur ? keep(o, cur, `${cur.replace(/^\w+=/, '')} (not found on this node)`) : o);
export const targetName = (raw: unknown) => { const t = target(raw); return t === 'spice' ? 'from the SPICE viewer' : t.startsWith('mapping=') ? `${t.slice(8)} (mapping)` : t.slice(5); };

// ---- USB ---------------------------------------------------------------------------

/** Fields for picking a USB device; `raw` is the current setting when editing. */
export function usbFields(node: string, raw?: string, show?: Field['show']): Field[] {
  const cur = target(raw), p = parse(raw);
  const list = once(async (): Promise<Opt[]> => {
    const [maps, devs] = await Promise.all([mapped('usb', node), opt<any[]>(`/nodes/${node}/hardware/usb`)]);
    const real = (devs ?? []).filter((d) => +d.class !== 9);
    const name = (d: any) => [d.manufacturer, d.product].filter(Boolean).join(' ') || `${d.vendid}:${d.prodid}`;
    return [...maps, ...real.map((d): Opt => [`host=${d.vendid}:${d.prodid}`, `${name(d)}, in any port`]),
      ...real.filter((d) => d.usbpath).map((d): Opt => [`host=${d.busnum}-${d.usbpath}`, `Port ${d.busnum}-${d.usbpath}, whatever is plugged in (now ${name(d)})`]), ['spice', 'From the SPICE viewer']]
      .filter(([x], i, a) => a.findIndex(([y]) => y === x) === i) as Opt[]; // two of the same stick are one choice
  });
  return [
    { k: 'usb', label: 'USB device', type: 'select', wide: true, req: true, def: cur, options: async () => missing(await list(), cur), show },
    { k: 'usb3', label: 'USB 3', type: 'check', def: raw === undefined ? '1' : on(flag(p, 'usb3')), show },
  ];
}
export const directNote = (to: string | undefined) => (to?.startsWith('host=') ? `The VM can't move to another node while it uses this.${isRoot() ? '' : ' Only root@pam can pick a device directly; ask for a mapping instead.'}` : undefined);

export const editUsb = (g: G, cfg: any, key: string) => openForm({
  title: `USB device ${key} of ${who(g)}`, ok: 'Save', warn: (v) => directNote(v.usb),
  fields: usbFields(g.node, cfg[key]),
  submit: (v) => save(g, cfg, key, buildUsb(cfg[key], v)),
});

// ---- PCI ---------------------------------------------------------------------------

type Pci = { id: string; iommugroup?: number; mdev?: number; device_name?: string; vendor_name?: string };

export function pciForm(node: string, cfg: any, raw?: string, show: (v: Vals) => boolean = () => true): { fields: Field[]; warn: (v: Vals) => string | undefined } {
  const p = parse(raw), all = allFunctions(target(raw)), q35 = /q35/.test(machineOf(cfg.machine));
  const cur = target(raw).split(';').map((x, i) => { const [k, a] = x.includes('=') ? x.split('=') : ['', x]; return k === 'mapping' || !a ? x : `${i ? '' : 'host='}${pciAddress(a)}`; }).join(';') + (all ? '.0' : '');
  let devs: Pci[] = [];
  const list = once(async (): Promise<Opt[]> => {
    // class 06 bridges, 05 memory controllers and 0b processors can't usefully be passed on
    const [maps, d] = await Promise.all([mapped('pci', node), opt<Pci[]>(`/nodes/${node}/hardware/pci?pci-class-blacklist=05;06;0b`)]);
    devs = d ?? [];
    return [...maps, ...devs.map((x): Opt => [`host=${pciAddress(x.id)}`, `${x.device_name ?? 'Unknown device'}${x.vendor_name ? ', ' + x.vendor_name : ''} (${x.id})`])];
  });
  const of = (v: Vals) => devs.find((d) => `host=${pciAddress(d.id)}` === v.pci);
  const parts = new Map<string, Promise<Opt[]>>();
  const mdevs = (v: Vals) => {
    const id = v.pci?.split('=')[1];
    if (!id || (v.pci.startsWith('host=') && !of(v)?.mdev)) return Promise.resolve<Opt[]>([]);
    if (!parts.has(id)) parts.set(id, opt<any[]>(`/nodes/${node}/hardware/pci/${encodeURIComponent(id)}/mdev`).then((l) => (l ?? []).map((m): Opt => [m.type, `${m.name ?? m.type} (${m.available} free)`])));
    return parts.get(id)!;
  };
  const mdev = prop(p, 'mdev');
  return {
    warn: (v) => {
      if (!show(v)) return undefined;
      const d = of(v), shared = d && d.iommugroup !== undefined && d.iommugroup >= 0 ? devs.filter((x) => x !== d && x.iommugroup === d.iommugroup && x.id.replace(/\.\d$/, '') !== d.id.replace(/\.\d$/, '')) : [];
      if (d && d.iommugroup === -1) return `IOMMU looks off on ${node}, so this device can't be passed on. Turn on VT-d or AMD-Vi in the node's BIOS first.`;
      if (shared.length) return `Can't be separated from ${shared.map((x) => x.device_name ?? x.id).join(', ')}: the node loses ${shared.length > 1 ? 'those' : 'that'} too while the VM runs.`;
      if (v.pci?.startsWith('host=')) return `The node can't use the device while the VM runs, and the VM can't move to another node.${isRoot() ? '' : ' Only root@pam can pick a device directly; ask for a mapping instead.'}`;
      return undefined;
    },
    fields: [
      { k: 'pci', label: 'PCI device', type: 'select', wide: true, req: true, def: cur, options: async () => missing(await list(), cur), show },
      { k: 'allfn', label: 'All its functions', type: 'check', def: on(all), help: 'A graphics card and its sound output, for example', show: (v) => show(v) && !!v.pci?.startsWith('host=') && !v.pci.includes(';') },
      { k: 'xvga', label: 'Primary graphics card', type: 'check', def: on(flag(p, 'x-vga')), help: 'The VM\'s console in Easyvisor then stays black', show },
      { k: 'mdev', label: 'Share of the device', type: 'select', def: mdev, options: async (v) => keep([['', 'the whole device'], ...(await mdevs(v))], mdev), help: 'For cards that can be split between VMs (vGPU)', show, more: true },
      { k: 'pcie', label: 'PCI Express', type: 'check', def: on(flag(p, 'pcie')), help: q35 ? undefined : 'Needs the q35 machine type, which this VM doesn\'t use', show, more: true },
      { k: 'rombar', label: 'Show its firmware to the VM (ROM-Bar)', type: 'check', def: on(flag(p, 'rombar', true)), show, more: true },
    ],
  };
}
/** Proxmox refuses to start a VM with a PCI Express device on another machine type. */
export const pciCheck = (cfg: any, v: Vals) => { if (v.pcie && !/q35/.test(machineOf(cfg.machine))) throw new Error('PCI Express needs the q35 machine type. Change it under Firmware and display, or untick PCI Express.'); };

export const editPci = (g: G, cfg: any, key: string) => {
  const f = pciForm(g.node, cfg, cfg[key]);
  openForm({
    title: `PCI device ${key} of ${who(g)}`, ok: 'Save', ...f,
    submit: async (v) => { pciCheck(cfg, v); return save(g, cfg, key, buildPci(cfg[key], v)); },
  });
};

// ---- device files for containers -------------------------------------------------------

export function devFields(raw?: string, show?: Field['show']): Field[] {
  const p = parse(raw);
  return [
    { k: 'path', label: 'Device on the node', wide: true, req: true, def: prop(p, 'path') || prop(p, ''), placeholder: '/dev/ttyUSB0 or /dev/dri/renderD128', check: (x) => (/^\/dev\/[^,\s]+$/.test(x) ? undefined : 'A path that starts with /dev/.'), show },
    { k: 'uid', label: 'Owner in the container (user ID)', def: prop(p, 'uid'), placeholder: '0 (root)', check: num(0), show },
    { k: 'gid', label: 'Group in the container (group ID)', def: prop(p, 'gid'), placeholder: '0 (root)', check: num(0), show },
    { k: 'mode', label: 'Access mode', def: prop(p, 'mode'), placeholder: '0660', check: (x) => (/^0[0-7]{3}$/.test(x) ? undefined : 'Four digits, like 0660.'), show },
    { k: 'ro', label: 'Read-only', type: 'check', def: on(flag(p, 'deny-write')), show },
  ];
}
export const editDev = (g: G, cfg: any, key: string) => openForm({
  title: `Device ${key.slice(3)} of ${who(g)}`, ok: 'Save', intro: isRoot() ? undefined : 'Only root@pam can change this.',
  fields: devFields(cfg[key]),
  submit: (v) => save(g, cfg, key, buildDev(cfg[key], v)),
});
