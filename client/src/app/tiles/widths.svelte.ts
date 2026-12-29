// The width a tile's text needs, measured once its rows are there and then
// kept, so tiles don't move while the page refreshes or pages are turned.
import { getContext, setContext, untrack } from 'svelte';
import { CARD, CELL_MAX, flexOf, KIND, type Width } from './widths';

/** Rows often fill in over a few seconds; until then the tile may still get wider. */
const SETTLE = 3000;
const KEY = 'ev_tile_widths', MOST = 300;
const read = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { return {}; } };
const known = read();
let due: ReturnType<typeof setTimeout> | undefined;
function remember(id: string, w: number) {
  if (known[id] === w) return;
  delete known[id]; known[id] = w;
  for (const k of Object.keys(known).slice(0, -MOST)) delete known[k];
  clearTimeout(due);
  due = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(known)); } catch { /* private windows may refuse */ } }, 500);
}

/** A copy of `el` as wide as its text wants to be, out of sight, so the page itself doesn't move. */
function natural(el: HTMLElement, cards: boolean): number {
  const at = el.closest('.tile') ?? el.parentElement;
  if (!at) return 0;
  const copy = el.cloneNode(true) as HTMLElement, room = document.createElement('div');
  room.setAttribute('aria-hidden', 'true'); room.inert = true;
  room.style.cssText = 'position:fixed;left:0;top:0;width:max-content;height:0;overflow:hidden;visibility:hidden;pointer-events:none';
  // a copied radio button with the same name would switch the original off
  for (const x of copy.querySelectorAll('[name],[id]')) { x.removeAttribute('name'); x.removeAttribute('id'); }
  for (const x of copy.querySelectorAll<HTMLElement>('.ub')) x.style.minWidth = '80px';
  if (cards) copy.style.cssText = 'display:block;width:max-content';
  else if (copy.tagName === 'TABLE') {
    copy.style.width = 'auto';
    for (const td of copy.querySelectorAll<HTMLElement>('tr.inside, tr.grp')) td.remove();
    for (const td of copy.querySelectorAll('td')) { const d = document.createElement('div'); d.style.cssText = `width:max-content;max-width:${CELL_MAX}px`; d.append(...td.childNodes); td.append(d); }
  }
  const items = cards ? [...copy.querySelectorAll<HTMLElement>('.t-card')] : [];
  for (const c of items) c.style.cssText = `width:max-content;max-width:${CARD.max}px`;
  room.append(copy); at.append(room);
  const w = cards ? Math.max(0, ...items.map((c) => c.offsetWidth)) : copy.offsetWidth;
  room.remove();
  return Math.ceil(w);
}

/** What a tile's text needs. `id` says which tile it is, for the next visit. */
export class Fit {
  w = $state(0);
  #id = '';
  #since = 0;
  /** Start again, with what was found last time: another page, another view. */
  start(id: string, guess: number) { if (id === this.#id) return; this.#id = id; this.#since = 0; this.w = known[id] ?? guess; }
  measure(el: HTMLElement | undefined, cards = false) {
    if (!el?.isConnected || typeof document === 'undefined') return;
    const t = Date.now(), first = !this.#since;
    if (first) this.#since = t; else if (t - this.#since > SETTLE) return;
    const w = natural(el, cards);
    if (!w) { if (first) this.#since = 0; return; }
    // the first real measure takes the place of the guess; after that it only grows
    untrack(() => { const next = first ? w : Math.max(this.w, w); if (Math.abs(next - this.w) > 1) this.w = next; remember(this.#id, this.w); });
  }
}

/** A place on the page with a width of its own (a dashboard's tile): the tile in it tells what it needs. */
export class Spot { need = $state.raw<Width>(300); }
const SPOT = Symbol('tile place');
export const provideSpot = () => setContext(SPOT, new Spot());
export const theSpot = () => getContext<Spot | undefined>(SPOT);
/** For tiles inside another tile. */
export const noSpot = () => setContext(SPOT, undefined);

/** The minimum of a tile: what the page asks for, else its kind's or its text's, whichever is more. */
export const minOf = (kind: string, asked: Width | undefined, text = 0): Width => {
  if (asked !== undefined) return asked;
  const k = KIND[kind] ?? 380;
  return k === 'row' ? k : Math.max(k, text);
};
export { flexOf };
