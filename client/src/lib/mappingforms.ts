// Add and edit resource mappings, on as many nodes as have the device.
import { opt, write, type Params } from './api';
import { nodes } from './cluster.svelte';
import { openForm, clean, ident, list, type Field, type Opt, type Vals } from './form.svelte';
import { once } from './optionforms';
import { parse, print, prop, set } from './devices';
import { entryNode, mapEntries, pciChoices, pciEntry, usbChoice, usbEntry, type MapKind, type PciHw } from './mappings';

const WHAT: Record<MapKind, string> = { usb: 'USB device', pci: 'PCI device', dir: 'Host folder' };
const online = () => nodes().filter((n) => n.status === 'online').map((n) => n.node!);

/** The part of the form that says what the name stands for on each node. */
function perNode(kind: MapKind, old: string[]) {
  const shown = online();
  const at = (n: string) => old.filter((e) => entryNode(e) === n);
  const hw = Object.fromEntries(shown.map((n) => [n, once(async () => (await opt<any[]>(kind === 'pci' ? `/nodes/${n}/hardware/pci?pci-class-blacklist=05;06;0b` : `/nodes/${n}/hardware/usb`)) ?? [])]));
  /** Keep a saved device in the list when the node doesn't have it right now. */
  const withSaved = (o: Opt[], saved: string[]): Opt[] => [...o, ...saved.filter((x) => x && !o.some(([y]) => y === x)).map((x): Opt => [x, `${x} (not found on this node)`])];
  const pciAt = (n: string) => at(n).map((e) => prop(parse(e), 'path'));
  const fields = (show: (v: Vals) => boolean = () => true): Field[] => shown.map((n): Field => {
    const k = `${kind}_${n}`;
    if (kind === 'dir') return { k, label: `Folder on ${n}`, show, def: prop(parse(at(n)[0]), 'path'), placeholder: 'not on this node', check: (x) => (/^\/[^,]*$/.test(x) ? undefined : 'A full path, like /mnt/media.') };
    if (kind === 'pci') return { k, label: `On ${n}`, type: 'multi', show, def: pciAt(n).join(','), options: async () => withSaved(pciChoices((await hw[n]()) as PciHw[]), pciAt(n)) };
    const saved = at(n)[0] ? usbChoice(at(n)[0]) : '';
    return { k, label: `On ${n}`, type: 'select', wide: true, show, def: saved, options: async () => {
      const l = (await hw[n]()).filter((d) => +d.class !== 9);
      const name = (d: any) => [d.manufacturer, d.product].filter(Boolean).join(' ') || `${d.vendid}:${d.prodid}`;
      const all = [...l.map((d): Opt => [`${d.vendid}:${d.prodid}`, `${name(d)}, in any port`]), ...l.filter((d) => d.usbpath).map((d): Opt => [`${d.vendid}:${d.prodid}@${d.busnum}-${d.usbpath}`, `${name(d)}, only in port ${d.busnum}-${d.usbpath}`])];
      return withSaved([['', 'not on this node'], ...all.filter(([x], i) => all.findIndex(([y]) => y === x) === i)], [saved]);
    } };
  });
  const build = async (v: Vals) => {
    const next: Record<string, string[]> = {};
    for (const n of shown) {
      const x = v[`${kind}_${n}`] ?? '', had = at(n);
      if (!x) continue;
      if (kind === 'dir') next[n] = [print(set(had[0] ? parse(had[0]) : [['node', n]], 'path', x.trim()))];
      else if (kind === 'usb') next[n] = [usbEntry(n, x, had[0])];
      else { const devs = (await hw[n]()) as PciHw[]; next[n] = list(x).map((p) => pciEntry(n, p, devs, had.find((e) => prop(parse(e), 'path') === p))); }
    }
    const map = mapEntries(old, shown, next);
    if (!map.length) throw new Error('Pick it on at least one node.');
    return map;
  };
  return { fields, build, hidden: [...new Set(old.map(entryNode).filter((n) => !shown.includes(n)))] };
}

const pciFlags = (o?: any, show?: Field['show']): Field[] => [
  { k: 'mdev', label: 'Can be split between VMs (vGPU)', type: 'check', def: +o?.mdev ? '1' : '', show, more: true },
  { k: 'live', label: 'Can move with a running VM (experimental)', type: 'check', def: +o?.['live-migration-capable'] ? '1' : '', show, more: true, help: 'Needs a card and driver that support it' },
];
const PCI_HELP = 'With several devices on one node, each VM that uses the name gets a free one.';

export const addMapping = () => {
  const kinds: MapKind[] = ['usb', 'pci', 'dir'];
  const by = Object.fromEntries(kinds.map((k) => [k, perNode(k, [])])) as Record<MapKind, ReturnType<typeof perNode>>;
  openForm({
    title: 'Add a resource mapping',
    intro: 'One name for a device or folder, so guests can use it by name and move between the nodes that have one.',
    warn: (v) => (v.kind === 'pci' ? PCI_HELP : undefined),
    fields: [
      { k: 'kind', label: 'Type', type: 'select', options: [['usb', 'USB device'], ['pci', 'PCI device (e.g. GPU)'], ['dir', 'Host folder']] },
      { k: 'id', label: 'Name', req: true, check: ident },
      ...kinds.flatMap((k) => by[k].fields((v) => v.kind === k)),
      { k: 'description', label: 'Note', wide: true },
      ...pciFlags(undefined, (v) => v.kind === 'pci'),
    ],
    submit: async (v) => {
      const map = await by[v.kind as MapKind].build(v);
      await write('POST', `/cluster/mapping/${v.kind}`, { ...clean({ id: v.id, description: v.description, mdev: v.kind === 'pci' && v.mdev ? 1 : '', 'live-migration-capable': v.kind === 'pci' && v.live ? 1 : '' }), map } as Params);
    },
  });
};

export async function editMapping(kind: MapKind, id: string) {
  const path = `/cluster/mapping/${kind}/${encodeURIComponent(id)}`;
  const o = (await opt<any>(path)) ?? {};
  const old: string[] = [o.map ?? []].flat();
  const per = perNode(kind, old);
  openForm({
    title: `Edit ${id}`, ok: 'Save',
    intro: [WHAT[kind] + '.', kind === 'pci' ? PCI_HELP : '', per.hidden.length ? `${per.hidden.join(', ')} can't be reached now and ${per.hidden.length > 1 ? 'keep' : 'keeps'} what is saved.` : ''].filter(Boolean).join(' '),
    fields: [...per.fields(), { k: 'description', label: 'Note', wide: true, def: o.description ?? '' }, ...(kind === 'pci' ? pciFlags(o) : [])],
    submit: async (v) => {
      const p: Params = { map: await per.build(v) };
      if (v.description) p.description = v.description; else if (o.description) p.delete = 'description';
      if (kind === 'pci') for (const [k, on] of [['mdev', v.mdev], ['live-migration-capable', v.live]] as const) if (!!on !== !!+(o[k] ?? 0)) p[k] = on ? 1 : 0;
      if (o.digest) p.digest = o.digest;
      await write('PUT', path, p);
    },
  });
}
