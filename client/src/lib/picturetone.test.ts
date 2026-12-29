import { describe, expect, it } from 'vitest';
import { toneOf } from './picturetone';

const px = (...p: [number, number[]][]) => p.flatMap(([n, c]) => Array(n).fill(c).flat());
const black = [0, 0, 0, 255], white = [255, 255, 255, 255], blue = [29, 99, 237, 255], none = [0, 0, 0, 0];

describe('the tone of a picture', () => {
  it('is dark or light for logos of one colour, whatever is see-through', () => {
    expect(toneOf(px([10, black], [90, none]))).toBe('dark');
    expect(toneOf(px([10, white], [90, none]))).toBe('light');
  });
  it('is dark for a black logo with a little colour', () => expect(toneOf(px([80, black], [20, blue]))).toBe('dark'));
  it('is neither for colours, for white on black, and for nothing at all', () => {
    expect(toneOf(px([100, blue]))).toBe('');
    expect(toneOf(px([80, black], [20, white]))).toBe('');
    expect(toneOf(px([100, none]))).toBe('');
  });
});
