// How text looks in shells and container consoles. Kept in this browser under
// the names Proxmox's own console page reads when it opens (pve-xterm-*), so
// the standard page's "My Settings" and Easyvisor share them.
export const FONT_KEYS = ['fontSize', 'fontFamily', 'letterSpacing', 'lineHeight'] as const;
export type ConsoleFont = Record<(typeof FONT_KEYS)[number], string>;
type Box = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const key = (k: string) => 'pve-xterm-' + k;

export const readFont = (s: Box = localStorage): ConsoleFont => Object.fromEntries(FONT_KEYS.map((k) => [k, s.getItem(key(k)) ?? ''])) as ConsoleFont;
/** An empty value goes back to the console's default. */
export function saveFont(f: ConsoleFont, s: Box = localStorage) {
  for (const k of FONT_KEYS) { const x = String(f[k] ?? '').trim(); if (x) s.setItem(key(k), x); else s.removeItem(key(k)); }
}
/** A value the console can't use would stop it from opening, so these are checked first. */
export function fontProblem(f: ConsoleFont): string {
  const n = (x: string) => (x.trim() === '' ? null : +x);
  const size = n(f.fontSize), gap = n(f.letterSpacing), line = n(f.lineHeight);
  if (size !== null && !(Number.isInteger(size) && size >= 6 && size <= 60)) return 'Size: a whole number from 6 to 60.';
  if (gap !== null && !(Number.isInteger(gap) && gap >= -5 && gap <= 20)) return 'Space between letters: a whole number from -5 to 20.';
  if (line !== null && !(line >= 1 && line <= 3)) return 'Line height: a number from 1 to 3.';
  return '';
}
