// The theme editor's arithmetic: works out every color of a theme from two,
// starting from one that comes with Easyvisor, and tells what the person set
// themselves. No browser calls, so it can be tested.
import { STANDARD } from './tokens.gen';

export type Tokens = Record<string, string>;
export type Start = { id: string; name: string; tokens: Tokens };
/** What the editor changes. `own` holds what the person set, by token. */
export type Draft = { base: string; bg: string; acc: string; own: Tokens };

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (v: string | undefined) => HEX.test(v ?? '');
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const mix = (a: string, b: string, part: number) => { const x = rgb(a), y = rgb(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * part).toString(16).padStart(2, '0')).join(''); };
const lum = (h: string) => { const [r, g, b] = rgb(h).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** 1 (the same) to 21 (black on white). Text needs 4.5. */
export const contrast = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const WHITE = '#ffffff', BLACK = '#000000', INK = '#08111d';
export const isDark = (bg: string) => contrast(bg, WHITE) > contrast(bg, BLACK);
const over = (acc: string) => (contrast(acc, WHITE) > contrast(acc, INK) ? WHITE : INK);

/** Colors that are the same thing in two places: the second follows the first until it is set itself. */
const FOLLOWS: Tokens = { 'dot-ok': 'ok', 'dot-warn': 'warn', 'dot-bad': 'bad' };

const full = (s?: Start): Tokens => ({ ...STANDARD, ...s?.tokens });
/** Every token of a theme that starts from `base`, before what the person set. */
export function workedOut(d: Pick<Draft, 'base' | 'bg' | 'acc'>, starts: Start[]): Tokens {
  const chosen = full(starts.find((s) => s.id === d.base));
  const dark = isDark(d.bg);
  // turned from dark to light or back: the rest comes from the standard theme of that kind
  const t = isDark(chosen.bg) === dark ? chosen : { ...full(starts.find((s) => s.id === (dark ? 'dark' : 'light'))), ...only(chosen, (k) => !isColor(k)) };
  const out: Tokens = { ...t, bg: d.bg, acc: d.acc };
  if (d.bg !== t.bg) {
    const text = t.text;
    Object.assign(out, dark
      ? { mute: mix(text, d.bg, 0.35), panel: mix(d.bg, '#a8c0e8', 0.055), panel2: mix(d.bg, '#a8c0e8', 0.1), line: mix(d.bg, text, 0.15), 'term-bg': mix(d.bg, BLACK, 0.3) }
      : { mute: mix(text, d.bg, 0.26), panel: mix(d.bg, WHITE, 0.85), panel2: mix(d.bg, BLACK, 0.03), line: mix(d.bg, text, 0.16) });
  }
  if (d.acc !== t.acc) out['on-acc'] = over(d.acc);
  return out;
}
export const isColor = (k: string) => (STANDARD[k] ?? '').startsWith('#');
const only = (t: Tokens, keep: (k: string) => boolean): Tokens => Object.fromEntries(Object.entries(t).filter(([k]) => keep(k)));

/** Every token as it will look. */
export function allTokens(d: Draft, starts: Start[]): Tokens {
  const out = { ...workedOut(d, starts), ...d.own };
  for (const [k, from] of Object.entries(FOLLOWS)) if (d.own[from] && !d.own[k]) out[k] = d.own[from];
  return out;
}

/** An existing theme, taken apart: the start that explains most of it, and the rest as the person's own. */
export function draftOf(tokens: Tokens, starts: Start[]): Draft {
  const all: Tokens = { ...STANDARD, ...tokens };
  const tries = starts.map((s): Draft => {
    const d = { base: s.id, bg: isHex(all.bg) ? all.bg : STANDARD.bg, acc: isHex(all.acc) ? all.acc : STANDARD.acc }, w = workedOut(d, starts);
    return { ...d, own: only(all, (k) => all[k] !== w[k]) };
  });
  // of two that explain as much, the one whose own two colors these are
  const score = (d: Draft) => { const s = full(starts.find((x) => x.id === d.base)); return Object.keys(d.own).length + (s.bg === d.bg ? 0 : 0.3) + (s.acc === d.acc ? 0 : 0.3); };
  return tries.reduce((a, b) => (score(b) < score(a) ? b : a));
}

/** What goes in the file: only what differs from the standard. */
export const toSave = (all: Tokens): Tokens => Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.trim()]).filter(([k, v]) => v && v !== STANDARD[k]));

/** Text and what it stands on. */
export const CHECKS: [string, string, string][] = [['Text on tiles', 'text', 'panel'], ['Quiet text on tiles', 'mute', 'panel'], ['Text on buttons', 'on-acc', 'acc'], ['Links on tiles', 'acc', 'panel']];
export const readable = (t: Tokens, a: string, b: string) => !isHex(t[a]) || !isHex(t[b]) || contrast(t[a], t[b]) >= 4.5;

/** The same draft with every checked text readable, changed as little as it takes. */
export function madeReadable(d: Draft, starts: Start[]): Draft {
  const t = allTokens(d, starts), own = { ...d.own };
  let acc = d.acc;
  for (const k of ['text', 'mute', 'acc']) if (!readable(t, k, 'panel')) {
    const to = lum(t.panel) < 0.18 ? WHITE : BLACK;
    let v = t[k];
    for (let i = 0; i < 60 && contrast(v, t.panel) < 4.6; i++) v = mix(v, to, 0.08);
    t[k] = v;
    if (k === 'acc') acc = v; else own[k] = v;
  }
  if (acc !== d.acc) delete own['on-acc'];
  const next = { ...d, acc, own }, now = allTokens(next, starts);
  if (!readable(now, 'on-acc', 'acc')) own['on-acc'] = over(acc);
  return next;
}

/** The choices under Basics, with the tokens each one sets. */
const px = (o: Record<string, number>): Tokens => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, `${v}px`]));
export const CORNERS: [string, Tokens][] = [['Square', px({ r: 0, 'r-sm': 0, 'cell-r': 0 })], ['Slight', px({ r: 5, 'r-sm': 3, 'cell-r': 3 })], ['Round', px({ r: 10, 'r-sm': 6, 'cell-r': 6 })], ['Full', px({ r: 18, 'r-sm': 11, 'cell-r': 11 })]];
export const SPACING: [string, Tokens][] = [['Tight', px({ 'tile-pad': 9, 'tile-gap': 9, 'row-pad': 4 })], ['Normal', px({ 'tile-pad': 14, 'tile-gap': 14, 'row-pad': 7 })], ['Roomy', px({ 'tile-pad': 20, 'tile-gap': 20, 'row-pad': 11 })]];
export const SIZES: [string, Tokens][] = [['Small', px({ fs: 13, 'fs-sm': 11, 'tile-title': 12 })], ['Normal', px({ fs: 14, 'fs-sm': 12, 'tile-title': 13 })], ['Large', px({ fs: 17, 'fs-sm': 15, 'tile-title': 16 })]];
export const SHAPES: [string, Tokens][] = [['Square', px({ 'tag-r': 2 })], ['Rounded', px({ 'tag-r': 6 })], ['Pill', px({ 'tag-r': 99 })]];
export const isPicked = (t: Tokens, set: Tokens) => Object.entries(set).every(([k, v]) => t[k] === v);

/** "Every value": plain names for the tokens, by group. What isn't here shows under "More" by its own name. */
export const GROUPS: [string, [string, string][]][] = [
  ['Page', [['bg', 'Page background'], ['panel', 'Tiles'], ['panel2', 'Boxes and fields'], ['line', 'Lines and borders'], ['text', 'Text'], ['mute', 'Quiet text']]],
  ['Accent', [['acc', 'Links, buttons, bars'], ['on-acc', 'Text on buttons'], ['on-fill', 'Text on red buttons and icons'], ['acc2', 'Second accent']]],
  ['Status', [['ok', 'Fine'], ['ok-text', 'Fine, text'], ['warn', 'Needs a look'], ['warn-text', 'Needs a look, text'], ['bad', 'Broken'], ['bad-text', 'Broken, text'], ['bad-bg', 'Broken, background'], ['dot-lock', 'Busy or moving'], ['dot-maint', 'Maintenance'], ['dot-off', 'Turned off'], ['dot-lost', 'Unreachable'], ['dot-lost-ring', 'Unreachable, ring']]],
  ['Tags', [['run-bg', 'Running'], ['run-fg', 'Running, text'], ['stop-bg', 'Stopped'], ['stop-fg', 'Stopped, text'], ['move-bg', 'Moving'], ['move-fg', 'Moving, text'], ['vm-bg', 'VM'], ['vm-fg', 'VM, text'], ['ct-bg', 'Container'], ['ct-fg', 'Container, text']]],
  ['Graphs', [['chart-1', 'First line'], ['chart-2', 'Second line'], ['chart-3', 'Third line'], ['chart-4', 'Fourth line']]],
  ['More', [['term-bg', 'Consoles and logs'], ['font', 'Font'], ['font-mono', 'Font for code'], ['fs', 'Text size'], ['fs-sm', 'Small text size'], ['tile-title', 'Tile title size'], ['r', 'Corners of tiles'], ['r-sm', 'Corners of buttons'], ['r-pill', 'Corners of round things'], ['cell-r', 'Corners of bars and boxes'], ['tag-r', 'Corners of tags'], ['tile-pad', 'Space inside tiles'], ['tile-gap', 'Space between tiles'], ['row-pad', 'Space around rows'], ['dot-size', 'Size of status dots'], ['dot-ring', 'Ring of status dots'], ['dot-ok', 'Dot: fine'], ['dot-warn', 'Dot: needs a look'], ['dot-bad', 'Dot: broken'], ['scrim', 'Behind dialogs'], ['shadow', 'Shadows'], ['row-line', 'Lines between rows'], ['row-hover', 'Row under the pointer'], ['hover', 'Button under the pointer']]],
];
/** Set under Tags with boxes to tick, not here. */
export const ELSEWHERE = ['tag-guest', 'tag-node'];
