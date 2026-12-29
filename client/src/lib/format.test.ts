import { describe, it, expect } from 'vitest';
import { size, duration, ago, pct } from './format';

describe('format', () => {
  it('sizes', () => {
    expect(size(0)).toBe('0 B');
    expect(size(1500)).toBe('1.5 KB');
    expect(size(3_663_391_335)).toBe('3.7 GB');
    expect(size(32_307_393_127)).toBe('32 GB');
    expect(size(null)).toBe('—');
  });
  it('durations and ages', () => {
    expect(duration(90000)).toBe('1 d');
    expect(duration(7200)).toBe('2 h');
    expect(ago(1000, 1000 + 7200)).toBe('2 h ago');
    expect(ago(1000, 1030)).toBe('just now');
  });
  it('percentages never divide by zero', () => {
    expect(pct(5, 0)).toBe(0);
    expect(pct(1, 3)).toBe(33);
  });
});
