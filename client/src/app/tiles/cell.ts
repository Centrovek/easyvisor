// What tiles work out from their data, without drawing anything.
import type { BarOf, Cell, Fact, Filter, Part } from './types';

const isPart = (c: Cell): c is Part => typeof c === 'object' && c !== null && !Array.isArray(c);
/** The words of a cell, for search, sorting and cards. `name` finds the name of a node or guest. */
export function cellText(c: Cell, name: (o: NonNullable<Part['obj']>) => string = (o) => String(o.node ?? o.vmid ?? '')): string {
  if (c == null || c === false) return '';
  if (Array.isArray(c)) return c.map((x) => cellText(x, name)).filter(Boolean).join(' ').replace(/ ([,.)])/g, '$1');
  if (!isPart(c)) return String(c);
  return [c.text ?? (c.obj && name(c.obj)), c.chip, c.small, c.mono].filter((x) => x != null && x !== '').join(' ');
}
export const isBlank = (c: Cell): boolean => c == null || c === false || c === '' || (Array.isArray(c) && c.every(isBlank));

/** Bars turn amber at 80% and red at 90% unless told otherwise. */
export const barPct = (b: BarOf) => (b.max > 0 ? Math.max(0, Math.min(100, (b.value / b.max) * 100)) : 0);
export const barTone = (b: BarOf) => { const p = b.max > 0 ? (b.value / b.max) * 100 : 0; return p >= (b.bad ?? 90) ? 'b' : p >= (b.warn ?? 80) ? 'w' : ''; };

/** The rows' own identity: `id`, then `vmid`, then the name. */
export const keyOf = (r: any): string => String(r?.id ?? r?.vmid ?? r?.name ?? r?.node ?? JSON.stringify(r));

export const compare = (x: string | number, y: string | number) => (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true }));

/** Filter buttons with how many rows each has; ones nothing fits are left out, unless picked. */
export function filterCounts<R>(rows: R[], filters: Filter<R>[], picked = '') {
  return filters.map(([label, fits]) => ({ label, n: rows.filter(fits).length })).filter((f) => f.n || f.label === picked);
}

/** Whether the search box shows: not set = once the list runs past a page, 0 = never, else from that many items. */
export const showSearch = (search: number | undefined, total: number, fits: number, typed: boolean) =>
  search === 0 ? false : typed || (search === undefined ? total > fits : total >= search);

/** Keys for rows that Proxmox knows only by their place: what is in them, and which one of several alike.
 *  A place would hand the tick on one row to another when the list changes elsewhere. */
export function keysOf(texts: string[]): string[] {
  const seen = new Map<string, number>();
  return texts.map((t) => { const n = seen.get(t) ?? 0; seen.set(t, n + 1); return `${t}#${n}`; });
}

/** Shift and a click tick (or untick) everything from the last clicked row to this one. */
export function tickRange(keys: string[], picked: string[], from: string | undefined, to: string, on: boolean): string[] {
  const a = from === undefined ? -1 : keys.indexOf(from), b = keys.indexOf(to);
  const hit = new Set(a < 0 || b < 0 ? [to] : keys.slice(Math.min(a, b), Math.max(a, b) + 1));
  return on ? [...picked, ...[...hit].filter((k) => !picked.includes(k))] : picked.filter((k) => !hit.has(k));
}

/** 'node/{node}' filled in from a row. */
export const fillPath = (pattern: string, r: any) => pattern.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(String(r?.[k] ?? '')));

/** A row differs from its default when it says so, or when its value isn't the default's text. */
export function factState(f: Fact): { changed: boolean; isDefault: boolean } {
  const v = cellText(f.val);
  const changed = f.changed ?? (f.def !== undefined && v !== '' && v !== f.def);
  return { changed, isDefault: f.isDefault ?? (f.def !== undefined && !changed) };
}
/** Facts under their headings, in order; a heading starts where the group changes. */
export function factGroups(l: Fact[]): [string, Fact[]][] {
  const out: [string, Fact[]][] = [];
  for (const f of l) { const g = f.group ?? ''; if (out.at(-1)?.[0] !== g) out.push([g, []]); out.at(-1)![1].push(f); }
  return out;
}

/** The biggest items until `cover` of the total is reached, at most `max`; the rest as a number. */
export function shares<T extends { value: number }>(items: T[], cover: number, max = Infinity) {
  const l = items.filter((x) => x.value > 0).sort((a, b) => b.value - a.value), total = l.reduce((a, x) => a + x.value, 0);
  const top: T[] = [];
  let sum = 0;
  for (const x of l) { if (top.length >= max || sum >= total * cover) break; top.push(x); sum += x.value; }
  return { top, total, rest: total - sum };
}

/** A log line that reports trouble. */
export const looksBad = (line: string) => /error|fail|crit|panic/i.test(line);

/** Pieces with commas between them: names in a sentence or a cell. Empty when there are none. */
export const joined = (l: Part[]): Cell => (l.length ? l.map((p, i) => (i < l.length - 1 ? { ...p, comma: true } : p)) : null);
