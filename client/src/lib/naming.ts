// Finds the names of nodes and guests in a finished sentence, so they can be
// drawn as tags (app/Named.svelte). Only the values put into a sentence are
// looked at, never its own words: a guest called "backup" doesn't turn
// "Delete the backup" into a tag.
import { cluster, type Res } from './cluster.svelte';
import { cutAs, madeOf } from './lang';

export type Bit = string | { r: Res; label: string; id: boolean };

/** Mark the names in a text that didn't come from our own sentences, like a
 *  message from Proxmox or Ceph, so that they are drawn as tags. Without `names`:
 *  the nodes. Returns the text as it was. */
export function tagged(text: string, names: (string | undefined)[] = cluster.resources.filter((r) => r.type === 'node').map((r) => r.node)): string {
  const l = cutNames(text, names.filter((n): n is string => !!n));
  if (l.length > 1 || typeof l[0] === 'object') cutAs(text, l);
  return text;
}
export function cutNames(text: string, names: string[]): (string | { value: string })[] {
  if (!names.length) return [text];
  const any = [...names].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return text.split(new RegExp(`(?<![\\w-])(${any})(?![\\w-])`)).map((x, i) => (i % 2 ? { value: x } : x)).filter((x) => x !== '');
}

/** `now` is the guest the page is about, which wins when several have the same name. */
export function bitsOf(text: string, all: Res[] = cluster.resources, now = '', about = '', of: typeof madeOf = madeOf, depth = 0): Bit[] {
  const parts = (depth < 4 ? of(text) : null) ?? (about && text.split(/\s|\?/).includes(about) ? [text.slice(0, text.lastIndexOf(about)), { value: about }, text.slice(text.lastIndexOf(about) + about.length)].filter((x) => x !== '') : null);
  // "2 guests (photos, music)" as one value: the names are in the brackets
  const inside = !parts && depth ? /^(.*\()([^()]+)(\).*)$/.exec(text) : null, names = inside?.[2].split(', ').map((x) => find(x, all, now));
  if (names?.every(Boolean)) return [inside![1], ...names.flatMap((n, j) => (j ? [' ', n!] : [n!])), inside![3]];
  if (!parts) return [text];
  const out: Bit[] = [];
  const add = (b: Bit) => { if (typeof b === 'string' && typeof out.at(-1) === 'string') out[out.length - 1] += b; else out.push(b); };
  parts.forEach((p, i) => {
    if (typeof p === 'string') return add(p);
    const before = parts[i - 1], quoted = typeof before === 'string' && /[“„«"]\s?$/.test(before);
    const names = quoted ? [] : p.value.split(', ').map((x) => find(x, all, now));
    if (names.length && names.every(Boolean)) names.forEach((n, j) => { if (j) add(' '); add(n!); });
    else bitsOf(p.value, all, now, '', of, depth + 1).forEach(add);
  });
  return out;
}

/** "node1", "photos" or "photos (102)". */
function find(x: string, all: Res[], now: string): Exclude<Bit, string> | null {
  if (!x) return null;
  const node = all.find((r) => r.type === 'node' && r.node === x);
  if (node) return { r: node, label: x, id: false };
  const [, name, id] = /^(.+) \((\d+)\)$/.exec(x) ?? [, x, ''];
  const l = all.filter((r) => (r.type === 'qemu' || r.type === 'lxc') && r.name === name && (!id || String(r.vmid) === id));
  const r = l.length === 1 ? l[0] : l.find((g) => String(g.vmid) === now);
  return r ? { r, label: name!, id: !!id } : null;
}
