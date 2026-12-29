import { describe, expect, it } from 'vitest';
import { cardsFit, flexOf, perLine } from './widths';

const line = (n: number, fit: number) => Array.from({ length: n }, (_, i) => perLine(n, fit, i));
describe('tile widths', () => {
  it('grows in proportion to the minimum', () => { expect(flexOf(300)).toBe('flex:300 1 300px'); expect(flexOf('row')).toBe('flex:1 1 100%'); });
  it('fits as many cards as there is room for', () => { expect(cardsFit(1000, 190)).toBe(5); expect(cardsFit(989, 190)).toBe(4); expect(cardsFit(100, 190)).toBe(1); });
  it('spreads cards evenly over the lines', () => {
    expect(line(7, 5)).toEqual([4, 4, 4, 4, 3, 3, 3]);
    expect(line(10, 5)).toEqual(Array(10).fill(5));
    expect(line(2, 5)).toEqual([2, 2]);
    expect(line(1, 5)).toEqual([1]);
    expect(line(11, 5)).toEqual([4, 4, 4, 4, 4, 4, 4, 4, 3, 3, 3]);
  });
});
