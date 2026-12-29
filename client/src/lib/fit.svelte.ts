// Page sizing: how many rows fit on screen, so lists fill the space they have.
// Full pages fit between the list's top and the dock (10 rows at least);
// dashboard tiles fit the height their grid row gives them (3 at least).
import { dock } from './consoles.svelte';
import { phone } from './phone.svelte';
import { T } from './tokens.gen';

/** The window's height, kept current. */
export const vp = $state({ h: typeof innerHeight === 'number' ? innerHeight : 800 });
if (typeof window !== 'undefined') addEventListener('resize', () => (vp.h = innerHeight));

// Minimums and the top bar's height come from docs/DESIGN-STANDARDS.md.
export const PAGE_MIN = T.pageMinRows;
export const TILE_MIN = T.tileMinRows;
/** Height taken at the bottom of the window: the dock, or on a phone the main links and the open consoles' tabs. */
export const below = () => (phone.on ? 56 + (dock.open.length ? 34 : 0) : dock.px || dock.height);
const HEADER = T.headerH; // the top bar; <main> starts under it

/**
 * Rows of `rowH` px that fit from the top of `el` down to the dock, keeping
 * `reserve` px below for a pager and padding. Reads vp.h and below(), so a
 * $derived using it updates when the window or the dock changes size.
 */
export function pageRows(el: HTMLElement | undefined, rowH: number, reserve = 90, min: number = PAGE_MIN) {
  const h = vp.h, d = below();
  if (!el || !(rowH > 5)) return min;
  const main = (el.getRootNode() as Document | ShadowRoot).querySelector('main');
  const top = el.getBoundingClientRect().top - (main?.getBoundingClientRect().top ?? 0) + HEADER;
  return Math.max(min, Math.floor((h - d - top - reserve) / rowH));
}

/** Rows of `rowH` px that fit in a tile box `h` px tall. */
export const tileRows = (h: number, rowH: number, min: number = TILE_MIN) => (h > 0 && rowH > 5 ? Math.max(min, Math.floor(h / rowH)) : min);
