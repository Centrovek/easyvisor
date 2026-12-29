import { expect, it } from 'vitest';
import { CHECKS, ELSEWHERE, GROUPS, allTokens, contrast, draftOf, isPicked, madeReadable, readable, toSave, workedOut, CORNERS, SPACING, SIZES, SHAPES, type Start } from './themecolors';
import { CSS_TOKENS, STANDARD } from './tokens.gen';

const files = import.meta.glob('../themes/*.json', { eager: true, import: 'default' }) as Record<string, { name: string; tokens: Record<string, string> }>;
const starts: Start[] = Object.entries(files).map(([p, f]) => ({ ...f, id: p.split('/').pop()!.replace('.json', '') }));

it('a theme that comes with Easyvisor opens as itself, with nothing of the person\'s own', () => {
  for (const s of starts) {
    const d = draftOf(s.tokens, starts);
    expect([d.base, d.own]).toEqual([s.id, {}]);
    expect(toSave(allTokens(d, starts))).toEqual(toSave({ ...STANDARD, ...s.tokens }));
  }
});
it('what was saved opens the same way again', () => {
  const d = { base: 'dark', bg: '#201020', acc: '#ff8800', own: { bad: '#ff0000', r: '18px', 'tag-guest': 'type cpu' } };
  const again = draftOf(toSave(allTokens(d, starts)), starts);
  expect(allTokens(again, starts)).toEqual(allTokens(d, starts));
  expect(again.own.bad).toBe('#ff0000');
});
it('works out the other colors, and turns light when the background does', () => {
  const w = workedOut({ base: 'dark', bg: '#fff8ee', acc: '#aa3300' }, starts);
  expect(contrast(w.text, w.panel)).toBeGreaterThan(7);
  expect(w['dot-off']).toBe('#000000');
  for (const [, a, b] of CHECKS) expect(readable(w, a, b)).toBe(true);
});
it('a dot follows its status color until it is set itself', () => {
  const d = { base: 'dark', bg: STANDARD.bg, acc: STANDARD.acc, own: { ok: '#00ff00' } as Record<string, string> };
  expect(allTokens(d, starts)['dot-ok']).toBe('#00ff00');
  expect(allTokens({ ...d, own: { ...d.own, 'dot-ok': '#112233' } }, starts)['dot-ok']).toBe('#112233');
});
it('makes everything readable', () => {
  for (const [bg, acc, mute] of [['#0f1318', '#203040', '#222222'], ['#ffffff', '#ffee00', '#eeeeee'], ['#808080', '#808080', '#808080']]) {
    const d = madeReadable({ base: 'dark', bg, acc, own: { mute, 'on-acc': acc } }, starts), t = allTokens(d, starts);
    for (const [name, a, b] of CHECKS) expect([bg, name, readable(t, a, b)]).toEqual([bg, name, true]);
  }
});
it('the standard is the middle choice of each group, and every value has a plain name', () => {
  for (const [l, i] of [[CORNERS, 2], [SPACING, 1], [SIZES, 1], [SHAPES, 1]] as const) expect(l.findIndex(([, s]) => isPicked(STANDARD, s))).toBe(i);
  expect([...GROUPS.flatMap((g) => g[1].map((x) => x[0])), ...ELSEWHERE].sort()).toEqual([...CSS_TOKENS].sort());
});

it('buttons can be read in every theme that comes with Easyvisor', () => {
  for (const s of starts) { const t = allTokens(draftOf(s.tokens, starts), starts); expect([s.id, readable(t, 'on-acc', 'acc')]).toEqual([s.id, true]); }
});
it('a theme saved before Dark had dark text on buttons keeps its white', () => {
  const t = allTokens(draftOf({ acc: '#1f4fa0' }, starts), starts);
  expect(t['on-acc']).toBe('#ffffff');
});
