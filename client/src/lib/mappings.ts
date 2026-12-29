// Resource mappings: one name for a USB device, PCI device or folder, with an
// entry for each node that has one ("node=pve1,path=0000:01:00.0,id=10de:2204").
// Pure, so it can be tested; the forms are in mappingforms.ts.
import { parse, print, prop, set, type Props } from './devices';

export type MapKind = 'usb' | 'pci' | 'dir';
export const entryNode = (raw: string) => prop(parse(raw), 'node');

/** A PCI device as a node lists it. */
export type PciHw = { id: string; vendor?: string; device?: string; subsystem_vendor?: string; subsystem_device?: string; iommugroup?: number; device_name?: string; vendor_name?: string };
const hex = (x?: string) => (x ?? '').replace(/^0x/, '');

/**
 * The entry for a PCI device. Proxmox compares the IDs and the IOMMU group with
 * the real device before a VM starts, and refuses if one is missing or differs.
 * A path without a function (0000:01:00) means all functions of the card.
 */
export function pciEntry(node: string, path: string, hw: PciHw[], old?: string): string {
  const d = hw.find((x) => x.id === path) ?? hw.find((x) => x.id === `${path}.0`);
  if (!d) return old ?? print([['node', node], ['path', path]]);
  let p: Props = old ? parse(old) : [['node', node]];
  p = set(p, 'path', path);
  p = set(p, 'id', `${hex(d.vendor)}:${hex(d.device)}`);
  p = set(p, 'subsystem-id', d.subsystem_vendor && d.subsystem_device ? `${hex(d.subsystem_vendor)}:${hex(d.subsystem_device)}` : '');
  p = set(p, 'iommugroup', d.iommugroup !== undefined && d.iommugroup >= 0 ? String(d.iommugroup) : '');
  return print(p);
}
/** Choices for one node: every device, and each card with several functions as a whole. */
export function pciChoices(hw: PciHw[]): [string, string][] {
  const name = (d: PciHw) => `${d.device_name ?? 'Unknown device'}${d.vendor_name ? ', ' + d.vendor_name : ''}`;
  const slot = (id: string) => id.replace(/\.\w$/, '');
  return hw.flatMap((d): [string, string][] => {
    const more = hw.filter((x) => slot(x.id) === slot(d.id)).length > 1;
    return [...(more && d.id.endsWith('.0') ? [[slot(d.id), `${name(d)}, all functions (${slot(d.id)})`] as [string, string]] : []), [d.id, `${name(d)} (${d.id})`]];
  });
}

/** A USB choice is "vendor:product", or "vendor:product@port" for one port only. */
export const usbChoice = (raw: string) => { const p = parse(raw); return prop(p, 'id') + (prop(p, 'path') ? '@' + prop(p, 'path') : ''); };
export function usbEntry(node: string, choice: string, old?: string): string {
  const [id, path] = choice.split('@');
  return print(set(set(old ? parse(old) : [['node', node]], 'id', id), 'path', path));
}

/** All entries after an edit: nodes the form didn't show keep theirs. */
export function mapEntries(old: string[], shown: string[], next: Record<string, string[]>): string[] {
  return [...old.filter((e) => !shown.includes(entryNode(e))), ...shown.flatMap((n) => next[n] ?? [])];
}
