// How wide tiles are: each has a minimum in
// pixels. As many as fit stand beside each other, and what is left of the line
// is shared in proportion to the minimums, so a line is always full.

/** The smallest width in pixels, or a line of its own. */
export type Width = number | 'row';

/** The minimum of each kind of tile. Tables and fixed-width text ask for more when their text needs it. */
export const KIND: Record<string, Width> = {
  list: 300, facts: 340, stats: 340, meter: 280, chart: 420, breakdown: 300, steps: 380, changes: 380, text: 380,
  matrix: 420, lanes: 560, diagram: 560, log: 560, console: 720, custom: 560, guide: 600, marks: 300, notice: 'row',
};
/** Cards: from the narrowest that looks right to the widest one that text can ask for. */
export const CARD = { min: 190, max: 320, gap: 10 };
/** Longer text in a table wraps instead of making the tile wider. */
export const CELL_MAX = 240;

/** What a table probably needs, before its rows are there. */
export const guess = (columns: number) => Math.max(300, columns * 110);

/** The style of a tile in its line: grows from its minimum in proportion to it, and is never wider than the page. */
export const flexOf = (w: Width) => (w === 'row' ? 'flex:1 1 100%' : `flex:${Math.round(w)} 1 ${Math.round(w)}px`);

/** How many cards stand in the line of card `i`: as many as fit, spread evenly, so that the last line isn't left with one or two. */
export function perLine(n: number, fit: number, i: number): number {
  const lines = Math.ceil(n / Math.max(1, fit)), few = Math.floor(n / lines), more = n % lines;
  return i < more * (few + 1) ? few + 1 : few;
}
/** How many cards of this width fit beside each other. */
export const cardsFit = (room: number, card: number) => Math.max(1, Math.floor((room + CARD.gap) / (card + CARD.gap)));
