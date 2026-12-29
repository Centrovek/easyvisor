// Measures a page's tiles and gives each list its number of rows.
import { getContext, setContext } from 'svelte';
import { untrack } from 'svelte';
import { below, vp } from '../../lib/fit.svelte';
import { T } from '../../lib/tokens.gen';
import { shareRows, type Box } from './heights';
import { Fit } from './widths.svelte';

const PAGER = 34;
/** What a tile with rows tells the page. */
export type Rows = { want: number; min?: number; pinned?: number; /** where its rows are, to measure them */ el?: () => HTMLElement | undefined };

export class Slot {
  /** How many rows it may show now. */
  n = $state<number>(T.tileMinRows);
  rows = $state.raw<Rows | null>(null);
  box: HTMLElement | undefined;
  inner: HTMLElement | undefined;
  /** The tallest row seen at this width: a mean would change with the page shown, and the layout with it. */
  rowH = 0;
  width = 0;
  /** How wide its text wants to be. */
  fit = new Fit();
}

export class Heights {
  #slots = new Set<Slot>();
  #el: HTMLElement | undefined;
  #due = 0;
  #watch: ResizeObserver | undefined;

  mount(el: HTMLElement) {
    this.#el = el;
    this.#watch = new ResizeObserver(() => this.soon());
    this.#watch.observe(el);
    for (const s of this.#slots) if (s.inner) this.#watch.observe(s.inner);
    // the page's heading above can change height too
    if (el.parentElement) this.#watch.observe(el.parentElement);
    return () => { this.#watch?.disconnect(); cancelAnimationFrame(this.#due); this.#el = undefined; };
  }
  add(s: Slot) {
    this.#slots.add(s);
    if (s.inner) this.#watch?.observe(s.inner);
    this.soon();
    return () => { this.#slots.delete(s); if (s.inner) this.#watch?.unobserve(s.inner); this.soon(); };
  }
  soon() { if (typeof requestAnimationFrame === 'undefined') return; cancelAnimationFrame(this.#due); this.#due = requestAnimationFrame(() => untrack(() => this.#share())); }

  #share() {
    const el = this.#el;
    if (!el?.isConnected) return;
    const main = el.closest('main');
    const top = el.getBoundingClientRect().top - (main?.getBoundingClientRect().top ?? 0) + T.headerH;
    const space = vp.h - below() - top - 24;
    const gap = parseFloat(getComputedStyle(el).rowGap) || 0;
    const slots = [...this.#slots].filter((s) => s.box?.isConnected && s.inner);
    const lists = slots.filter((s) => s.rows).length, alone = slots.length === 1;
    const boxes = slots.map((s): Box => {
      const st = getComputedStyle(s.box!), pad = s.box!.offsetHeight - s.box!.clientHeight + parseFloat(st.paddingTop) + parseFloat(st.paddingBottom);
      const line = Math.round(s.box!.getBoundingClientRect().top - el.getBoundingClientRect().top), tall = s.inner!.offsetHeight + pad, r = s.rows;
      if (!r) return { line, frame: tall };
      const list = r.el?.(), trs = list ? ([...list.querySelectorAll('[data-row]')] as HTMLElement[]).filter((x) => x.closest('[data-rows]') === list) : [];
      if (s.width !== s.box!.offsetWidth) { s.rowH = 0; s.width = s.box!.offsetWidth; }
      // cards stand beside each other, so a row's share of the height is what counts
      const used = trs.length ? Math.max(...trs.map((x) => x.getBoundingClientRect().bottom)) - Math.min(...trs.map((x) => x.getBoundingClientRect().top)) : 0;
      const flat = trs.reduce((a, x) => a + x.offsetHeight, 0);
      const cards = list?.dataset.rows === 'cards';
      s.rowH = Math.max(s.rowH, trs.length ? (cards ? used / trs.length : flat / trs.length) : 0) || 36;
      const pager = s.inner!.querySelector(':scope > .pager') as HTMLElement | null;
      return { line, frame: tall - (cards ? used : flat) - (pager?.offsetHeight ?? 0), rowH: s.rowH, want: r.want, min: r.min ?? (alone && lists === 1 ? T.pageMinRows : T.tileMinRows), pager: PAGER, pinned: r.pinned };
    });
    shareRows(boxes, space, gap).forEach((n, i) => { if (slots[i].rows && slots[i].n !== n) slots[i].n = Math.max(1, n); });
  }
}

const KEY = Symbol('tile heights');
export const provideHeights = () => setContext(KEY, new Heights());
/** For tiles inside another tile (Inside.svelte): nothing to share. */
export const noHeights = () => setContext(KEY, undefined);
export const theHeights = () => getContext<Heights | undefined>(KEY);
