// What a person chose for a list (view, filter, sorting, rows per page), kept
// in this browser. One choice per page and title: every node's Disks page
// shares it, and so does every guest's.
export type Choice = { view?: 'list' | 'cards'; filter?: string; sort?: [string, number]; pin?: number };

/** "node/pve1/disks" and "vm/100" are one page each for every node and guest. */
export const pageOf = (path: string) => path.replace(/^(node|vm|ct|storage|sdn)\/[^/]+/, '$1/*');
const at = (path: string, list: string) => `ev_list_${pageOf(path)}|${list}`;

export function readChoice(path: string, list: string): Choice {
  try { return JSON.parse(localStorage.getItem(at(path, list)) ?? '{}') ?? {}; } catch { return {}; }
}
export function saveChoice(path: string, list: string, c: Choice) {
  const kept = Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined));
  try { if (Object.keys(kept).length) localStorage.setItem(at(path, list), JSON.stringify(kept)); else localStorage.removeItem(at(path, list)); } catch { /* private windows may refuse */ }
}
