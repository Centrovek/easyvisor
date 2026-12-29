import { test, expect } from 'vitest';
// @ts-expect-error plain .mjs build script
import { update } from '../../scripts/tile-usage.mjs';

test('the "Tiles in use" table is current (run npm run tiles)', () => {
  expect(update(true)).toBe(false);
});
