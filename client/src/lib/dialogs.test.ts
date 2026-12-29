// Every dialog is shown in the one frame, Modal.svelte (docs/DESIGN-STANDARDS.md, Dialogs).
import { expect, it } from 'vitest';

const files = import.meta.glob('../app/**/*.svelte', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;

it('no page or component draws a dialog of its own', () => {
  expect(files['../app/Modal.svelte']).toContain('<dialog');
  const own = Object.entries(files).filter(([f, text]) => !f.endsWith('/Modal.svelte') && /<dialog\b|role="(alert)?dialog"|aria-modal|var\(--scrim\)/.test(text)).map(([f]) => f);
  expect(own).toEqual([]);
});
