// "My pages": pages people put together themselves from tiles, kept in this
// browser. Which guests a tile is about is kept as a rule ("with the tag
// media"), so new guests join by themselves. What a tile looks like is in
// app/Widget.svelte, the choice of tiles in app/widgets.ts.
import type { Res } from './cluster.svelte';

/** Which guests: all, those with one of these tags, picked one by one (VM IDs), on these nodes, or in these pools. */
export type Which = { by: 'all' | 'tag' | 'pick' | 'node' | 'pool'; v: string[] };
export type Link = { text: string; href: string };
/** What can be done with a tile's guests from the page. */
export type Doing = 'start' | 'shutdown' | 'reboot' | 'backup';
export type MyTile = {
  id: string;
  /** which tile (app/widgets.ts) */ k: string;
  /** the smallest width in pixels: 0 = what it needs, 9999 = a line of its own */ w: number;
  /** only VMs or only containers, for tiles that come from those dashboards */ of?: 'vm' | 'ct';
  title?: string; /** not set = the page's guests */ which?: Which;
  cols?: string[]; /** storages, as storeKey() writes them; not set = all */ stores?: string[];
  links?: Link[]; acts?: Doing[]; text?: string;
};
/** What a tile elsewhere says about itself, so that it can be added to a page. */
export type Pin = Omit<MyTile, 'id' | 'w'> & { w?: number };
export type MyPage = { id: string; name: string; /** the guests its tiles are about; not set = all */ which?: Which; tiles: MyTile[] };

/** The smallest widths a person can choose for a tile: 0 = what it needs, 9999 = a line of its own. */
export const SIZES = [0, 230, 310, 470, 630, 9999];

export const tagsOfGuest = (g: Res) => String(g.tags ?? '').split(/[;,\s]+/).filter(Boolean);
export function chosen(w: Which | undefined, g: Res): boolean {
  if (!w || w.by === 'all') return true;
  if (w.by === 'tag') return tagsOfGuest(g).some((t) => w.v.includes(t));
  return w.v.includes(String(w.by === 'pick' ? g.vmid : w.by === 'node' ? g.node : g.pool ?? ''));
}

/** Only web addresses: a link may never run something in the page. */
export function webAddress(s: string): string | null {
  const t = s.trim();
  try { const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `http://${t}`); return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname ? u.href : null; } catch { return null; }
}
/** One link per line, "Name | address" or only the address. `bad` is the first line that isn't one. */
export function readLinks(text: string): { links: Link[]; bad?: string } {
  const links: Link[] = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const i = line.lastIndexOf('|'), name = i < 0 ? '' : line.slice(0, i).trim(), at = line.slice(i + 1).trim();
    const href = /\s/.test(at) ? null : webAddress(at);
    if (!href) return { links, bad: line };
    links.push({ text: name || at.replace(/^https?:\/\//, '').replace(/\/$/, ''), href });
  }
  return { links };
}
export const writeLinks = (l: Link[] = []) => l.map((x) => `${x.text} | ${x.href}`).join('\n');

// ---- keeping them

const KEY = 'ev_pages', HOME = 'ev_home';
const strings = (x: unknown): string[] | undefined => (Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string') : undefined);
const which = (x: any): Which | undefined => (x && ['all', 'tag', 'pick', 'node', 'pool'].includes(x.by) ? { by: x.by, v: strings(x.v) ?? [] } : undefined);
const newId = () => Math.random().toString(36).slice(2, 10);
function tile(x: any): MyTile | null {
  if (typeof x?.k !== 'string') return null;
  const t: MyTile = { id: typeof x.id === 'string' ? x.id : newId(), k: x.k, w: SIZES.includes(x.w) ? x.w : 0 };
  if (x.of === 'vm' || x.of === 'ct') t.of = x.of;
  if (typeof x.title === 'string' && x.title) t.title = x.title;
  if (typeof x.text === 'string') t.text = x.text;
  if (which(x.which)) t.which = which(x.which);
  for (const k of ['cols', 'stores'] as const) if (strings(x[k])) t[k] = strings(x[k]);
  if (strings(x.acts)) t.acts = strings(x.acts)!.filter((a): a is Doing => ['start', 'shutdown', 'reboot', 'backup'].includes(a));
  if (Array.isArray(x.links)) t.links = x.links.filter((l: any) => typeof l?.text === 'string' && typeof l.href === 'string' && webAddress(l.href)).map((l: any) => ({ text: l.text, href: l.href }));
  return t;
}
/** What was saved, without anything that doesn't belong there. */
export function readPages(saved: string | null): MyPage[] {
  try {
    const l = JSON.parse(saved ?? '[]');
    return Array.isArray(l) ? l.filter((p) => typeof p?.id === 'string' && /^[\w-]+$/.test(p.id) && typeof p.name === 'string').map((p) => ({ id: p.id, name: p.name, which: which(p.which), tiles: (Array.isArray(p.tiles) ? p.tiles : []).map(tile).filter((t: MyTile | null): t is MyTile => !!t) })) : [];
  } catch { return []; }
}
const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); return true; } catch { return false; } };

export const mine = $state({ pages: readPages(get(KEY)), /** the page Easyvisor opens on, '' = Hypervisors */ home: get(HOME) ?? '', /** the browser didn't keep the last change */ lost: false });
const save = () => { mine.lost = !put(KEY, JSON.stringify(mine.pages)); };
// another tab changed them: go on from there, or this one's next change would undo it
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === KEY) mine.pages = readPages(e.newValue); if (e.key === HOME) mine.home = e.newValue ?? ''; });

export const myPage = (id: string) => mine.pages.find((p) => p.id === id);
export const pathOf = (p: { id: string }) => `my/${p.id}`;
export function addPage(p: Omit<MyPage, 'id' | 'tiles'> & { tiles: Pin[] }): MyPage {
  const made: MyPage = { ...p, id: newId(), tiles: p.tiles.map((t) => ({ ...t, w: t.w ?? 0, id: newId() })) };
  mine.pages.push(made); save();
  return made;
}
export function change(id: string, f: (p: MyPage) => void) {
  const p = myPage(id);
  if (p) { f(p); save(); }
}
export const addTile = (id: string, t: Pin) => change(id, (p) => { p.tiles.push({ ...$state.snapshot(t) as Pin, w: t.w ?? 0, id: newId() }); });
export function removePage(id: string) {
  mine.pages = mine.pages.filter((p) => p.id !== id); save();
  if (mine.home === `my/${id}`) setHome('');
}
export function setHome(path: string) { mine.home = path; put(HOME, path || null); }
