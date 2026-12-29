// How tall each tile gets: every tile its
// minimum first, then the space left is shared out a row at a time to every
// tile that still has data to show. Works on numbers only; heights.svelte.ts
// measures the page.

/** A tile as the sharing sees it. Tiles without rows are as tall as they are. */
export type Box = {
  /** Which row of the page it is in: tiles beside each other share their height. */ line: number;
  /** Everything but its data rows, without a pager. */ frame: number;
  rowH?: number; /** the fewest rows it shows */ min?: number; /** the rows it has */ want?: number;
  /** What a pager adds, when not every row shows. */ pager?: number;
  /** The number of rows the user typed: it stays at that. */ pinned?: number;
};
const tall = (b: Box, n: number) => b.frame + (b.rowH ?? 0) * n + (n < (b.want ?? 0) ? b.pager ?? 0 : 0);

/** How many rows each tile shows, given the height there is for all of them. */
export function shareRows(boxes: Box[], space: number, gap: number): number[] {
  const want = boxes.map((b) => b.want ?? 0);
  // one row too many for the minimum shows anyway: a pager would take as much room
  const n = boxes.map((b, i) => (b.pinned ? Math.min(b.pinned, want[i]) : want[i] === (b.min ?? 0) + 1 ? want[i] : Math.min(b.min ?? 0, want[i])));
  const lines = [...new Set(boxes.map((b) => b.line))];
  const total = () => lines.reduce((a, l) => a + Math.max(...boxes.map((b, i) => (b.line === l ? tall(b, n[i]) : 0))), 0) + gap * Math.max(0, lines.length - 1);
  const growing = new Set(boxes.flatMap((b, i) => (!b.pinned && n[i] < want[i] ? [i] : [])));
  while (growing.size) for (const i of [...growing]) {
    // beside a taller tile a row costs nothing, so it may show even on a page that has to scroll
    const was = n[i], room = Math.max(space, total());
    n[i]++;
    if (total() > room) {
      // the last row can cost less than nothing: it does away with the pager
      n[i] = want[i];
      if (total() > room) n[i] = was;
      growing.delete(i);
    } else if (n[i] >= want[i]) growing.delete(i);
  }
  return n;
}
