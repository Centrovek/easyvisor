// How storage looks in lists and tiles, so it is the same on every page.
import { cluster, nodes } from '../lib/cluster.svelte';
import { size, pct } from '../lib/format';
import { freeOf } from '../lib/storagefree.svelte';
import { CONTENT, KINDS, contents, kindName, kindWhat, room, type Store, type Trouble, type Use } from '../lib/storageview';
import { joined, type Cell, type Dot } from './tiles';

export const kindCell = (type: unknown): Cell => [{ chip: kindName(type) }, { small: kindWhat(type) }];
export const holdsCell = (content: unknown): Cell => contents(content).map((t) => ({ chip: CONTENT[t] ?? t }));
/** "1.2 TB free of 2 TB", with its bar. */
export const spaceCell = (used: number, total: number, free: number): Cell => !!total && [`${size(free)} free of ${size(total)}`, { bar: { value: used, max: total } }];
/** What guests were promised, against what fits. */
export const promisedCell = (promised: number, total: number): Cell => !!promised && [!!total && { text: `${pct(promised, total)}%`, tone: promised > total ? 'warn' : undefined }, { small: size(promised) }];

const USE: Record<Use, string> = { guests: 'Guest disks', backup: 'Backups', files: 'ISOs and templates' };
/** For a stats tile: where there is room for each thing. */
export const roomItems = (stores: Store[], none: string): { label: string; dot: Dot | null; val: Cell; sub: Cell }[] =>
  room(stores).map(({ use, on }) => {
    const [best, ...more] = on;
    if (!best) return { label: USE[use], dot: 'o' as const, val: 'Nowhere', sub: none };
    const p = pct(best.used, best.total);
    return { label: USE[use], dot: p >= 95 ? 'b' as const : p >= 85 ? 'w' as const : '' as const, val: `${size(best.free)} free`,
      sub: [{ text: best.storage, to: `storage/${best.storage}` }, more.length > 0 && ['· also on', joined(more.map((s) => ({ text: s.storage, to: `storage/${s.storage}` })))]] };
  });

/** What is wrong, in a sentence. */
export function troubleCell(t: Trouble): Cell {
  if (t.is === 'full') return `${t.pct}% full`;
  if (t.is === 'promised') return `Guests were promised ${t.pct}% of its space, so it can fill up`;
  return t.all ? 'No node reaches it now' : ['Not reachable from', joined(t.nodes.map((n) => ({ obj: { node: n } })))];
}

/** A storage's name, with what kind it is, for the disk of a guest. */
export function onStorage(volume: unknown): Cell {
  const v = String(volume ?? ''), id = v.split(':')[0];
  if (!v.includes(':')) return v;
  const r = cluster.resources.find((x) => x.type === 'storage' && x.storage === id);
  return [{ text: id, to: `storage/${id}` }, r?.plugintype && r.plugintype in KINDS && { small: `(${kindName(r.plugintype)})` }];
}

/** The storages of the cluster's list on these nodes, as places to put things. A shared one once, from a node where it answers. */
export function storesOn(rows: any[]): Store[] {
  const by = new Map<string, any>();
  for (const r of rows) if (!by.has(r.storage) || (by.get(r.storage).status !== 'available' && r.status === 'available')) by.set(r.storage, r);
  return [...by.values()].map((r) => ({ storage: r.storage, type: r.plugintype ?? '', content: r.content ?? '', used: r.disk ?? 0, total: r.maxdisk ?? 0, free: freeOf(r), up: r.status === 'available' }));
}
/** Links to the page of each node that has storage of its own. */
export const nodeLinks = (): Cell => joined(nodes().map((n) => ({ obj: { node: n.node }, to: `node/${n.node}/storage` })));
