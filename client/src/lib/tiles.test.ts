// What the tiles work out before drawing: heights, search, filters, defaults.
import { describe, expect, test } from 'vitest';
import { shareRows, type Box } from '../app/tiles/heights';
import { barPct, barTone, cellText, compare, factGroups, factState, fillPath, filterCounts, keyOf, shares, showSearch } from '../app/tiles/cell';
import { pageOf } from '../app/tiles/choices';
// @ts-expect-error a build script without types
import { ownMarkup, fixedText } from '../../scripts/design-lint.mjs';

const list = (line: number, want: number, more: Partial<Box> = {}): Box => ({ line, frame: 50, rowH: 30, min: 3, want, pager: 34, ...more });

describe('tile heights', () => {
  test('every tile gets its minimum, even when the page has to scroll', () => {
    expect(shareRows([list(0, 20), list(1, 20)], 100, 14)).toEqual([3, 3]);
  });
  test('a list with fewer rows than its minimum shows only those', () => {
    expect(shareRows([list(0, 2)], 1000, 14)).toEqual([2]);
  });
  test('space left is shared out evenly', () => {
    const [a, b] = shareRows([list(0, 50), list(1, 50)], 1000, 14);
    expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
    expect(a).toBeGreaterThan(10);
  });
  test('a tile that shows everything leaves its share to the others', () => {
    const [a, b] = shareRows([list(0, 5), list(1, 50)], 1000, 14);
    expect(a).toBe(5);
    expect(b).toBeGreaterThan(20);
  });
  test('a typed number of rows stays, and the rest share what is left', () => {
    const [a, b] = shareRows([list(0, 50, { pinned: 12 }), list(1, 50)], 700, 14);
    expect(a).toBe(12);
    expect(50 + 12 * 30 + 34 + 14 + 50 + b * 30 + 34).toBeLessThanOrEqual(700);
  });
  test('tiles beside each other share their height, so the lower one grows for free', () => {
    const [a, b] = shareRows([list(0, 50), list(0, 50)], 500, 14);
    expect(a).toBe(b);
    expect(shareRows([{ line: 0, frame: 600 }, list(0, 50)], 200, 14)[1]).toBe(17);
  });
  test('the last row fits where the pager was', () => {
    // 3 rows and a pager are 174; 4 rows without one are 170
    expect(shareRows([list(0, 4)], 175, 14)).toEqual([4]);
  });
  test('never taller than the space once the minimums fit', () => {
    for (let space = 400; space < 900; space += 37) {
      const boxes = [list(0, 9), list(1, 40), { line: 2, frame: 80 }], n = shareRows(boxes, space, 14);
      const used = boxes.reduce((a, b, i) => a + b.frame + (b.rowH ?? 0) * n[i] + (n[i] < (b.want ?? 0) ? 34 : 0), 28);
      if (used > space) expect(n.slice(0, 2)).toEqual([3, 3]);
    }
  });
});

describe('cells', () => {
  test('their words, with names looked up', () => {
    expect(cellText(['On', { obj: { node: 'pve1' } }, { chip: 'new' }, null, false], () => 'node one')).toBe('On node one new');
    expect(cellText({ text: 0 })).toBe('0');
    expect(cellText(undefined)).toBe('');
  });
  test('numbers in words sort as numbers', () => {
    expect(['vm-10', 'vm-9'].sort(compare)).toEqual(['vm-9', 'vm-10']);
    expect(compare(2, 10)).toBeLessThan(0);
  });
  test('bars change colour at 80 and 90%, or where told to', () => {
    expect([79, 80, 90].map((value) => barTone({ value, max: 100 }))).toEqual(['', 'w', 'b']);
    expect(barTone({ value: 76, max: 100, warn: 75, bad: 85 })).toBe('w');
    expect(barPct({ value: 5, max: 0 })).toBe(0);
  });
});

describe('lists', () => {
  test('a row is known by its id, then VM ID, then name', () => {
    expect([{ id: 'a', vmid: 1 }, { vmid: 1, name: 'x' }, { name: 'x' }].map(keyOf)).toEqual(['a', '1', 'x']);
  });
  test('search shows once a list runs past its page, from a set size, or never', () => {
    expect(showSearch(undefined, 9, 10, false)).toBe(false);
    expect(showSearch(undefined, 11, 10, false)).toBe(true);
    expect(showSearch(20, 19, 5, false)).toBe(false);
    expect(showSearch(0, 500, 5, false)).toBe(false);
    expect(showSearch(undefined, 2, 10, true)).toBe(true); // still typed in
  });
  test('filters have counts, and one that nothing fits is left out unless picked', () => {
    const f: [string, (n: number) => boolean][] = [['Even', (n) => n % 2 === 0], ['Big', (n) => n > 10]];
    expect(filterCounts([1, 2, 4], f)).toEqual([{ label: 'Even', n: 2 }]);
    expect(filterCounts([1, 2, 4], f, 'Big').map((x) => x.n)).toEqual([2, 0]);
  });
  test('address patterns are filled in from the row', () => {
    expect(fillPath('node/{node}/x', { node: 'a b' })).toBe('node/a%20b/x');
  });
  test('choices are shared by the same page of every node and guest', () => {
    expect([pageOf('node/pve1/disks'), pageOf('vm/100'), pageOf('users')]).toEqual(['node/*/disks', 'vm/*', 'users']);
  });
});

describe('facts and shares', () => {
  test('a value that differs from its default is marked as changed', () => {
    expect(factState({ label: 'x', val: 'de', def: 'en' })).toEqual({ changed: true, isDefault: false });
    expect(factState({ label: 'x', val: 'en', def: 'en' })).toEqual({ changed: false, isDefault: true });
    expect(factState({ label: 'x', def: 'en' })).toEqual({ changed: false, isDefault: true });
    expect(factState({ label: 'x', val: 'y' })).toEqual({ changed: false, isDefault: false });
  });
  test('a heading starts where the group changes', () => {
    expect(factGroups([{ label: 'a' }, { label: 'b', group: 'G' }, { label: 'c', group: 'G' }]).map(([g, l]) => [g, l.length])).toEqual([['', 1], ['G', 2]]);
  });
  test('shares list the biggest until enough is covered', () => {
    const r = shares([{ value: 1 }, { value: 80 }, { value: 19 }, { value: 0 }], 0.8);
    expect(r).toEqual({ top: [{ value: 80 }], total: 100, rest: 20 });
    expect(shares([{ value: 50 }, { value: 50 }], 1, 1).rest).toBe(50);
  });
});

test('pages leave tables and cards to the tiles', () => {
  expect(ownMarkup).toEqual([]);
});

test('text on the accent colour or on red follows the theme', () => { expect(fixedText).toEqual([]); });
