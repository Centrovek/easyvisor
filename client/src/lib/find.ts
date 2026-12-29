// The search box in the top bar: nodes, guests, storage and pools of the
// whole cluster, from the list that is already loaded.
import type { Res } from './cluster.svelte';

export type Hit = { r: Res; path: string; label: string; what: string };
const describe = (r: Res): Hit | null =>
  r.type === 'node' ? { r, path: `node/${r.node}`, label: r.node!, what: 'node' }
  : r.type === 'qemu' || r.type === 'lxc' ? { r, path: `${r.type === 'qemu' ? 'vm' : 'ct'}/${r.vmid}`, label: r.name ?? String(r.vmid), what: `${r.template ? 'template' : r.type === 'qemu' ? 'VM' : 'container'} ${r.vmid} on ${r.node}` }
  : r.type === 'storage' ? { r, path: `storage/${r.storage}`, label: r.storage!, what: 'storage' }
  : r.type === 'pool' && r.pool ? { r, path: 'pools', label: r.pool, what: 'pool' } : null;

/** The best matches first: a name or ID that starts with the text, then names with it inside, then tags and nodes. Every word must match. */
export function search(all: Res[], text: string, max = 10): Hit[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const seen = new Set<string>(), out: { h: Hit; rank: number }[] = [];
  for (const r of all) {
    const h = describe(r);
    if (!h || seen.has(h.what + h.label + h.path)) continue; // shared storage is listed once per node
    const name = h.label.toLowerCase(), id = String(r.vmid ?? ''), rest = `${h.what} ${r.tags ?? ''} ${r.pool ?? ''}`.toLowerCase();
    if (!words.every((w) => name.includes(w) || rest.includes(w))) continue;
    seen.add(h.what + h.label + h.path);
    const w = words[0];
    out.push({ h, rank: name === w || id === w ? 0 : name.startsWith(w) || id.startsWith(w) ? 1 : name.includes(w) ? 2 : 3 });
  }
  return out.sort((a, b) => a.rank - b.rank || a.h.label.localeCompare(b.h.label)).slice(0, max).map((x) => x.h);
}
