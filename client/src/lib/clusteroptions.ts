// The cluster-wide settings (datacenter.cfg): reading each one whether Proxmox
// sends it as text or already split up, and writing one part of it without
// losing the rest. Pure, so it can be tested.
import { print, set, type Props } from './devices';

const text = (v: unknown) => (typeof v === 'boolean' ? (v ? '1' : '0') : Array.isArray(v) ? v.join(';') : String(v ?? ''));
/** A setting's parts. `main` names the part that may stand alone ("secure" for type=secure). */
export function parts(raw: unknown, main = ''): Record<string, string> {
  if (raw && typeof raw === 'object') return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, text(v)]));
  return Object.fromEntries(String(raw ?? '').split(',').filter(Boolean).map((x) => { const i = x.indexOf('='); return i < 0 ? [main, x] : [x.slice(0, i), x.slice(i + 1)]; }));
}
/** The setting with some parts changed. An empty part goes; the ones not named stay. */
export function withParts(raw: unknown, want: Record<string, string | undefined>, main = ''): string {
  let p: Props = Object.entries(parts(raw, main));
  for (const [k, v] of Object.entries(want)) if (v !== undefined) p = set(p, k, v);
  return print(p.filter(([, v]) => v !== ''));
}
/** What to send for the settings in `want`: changed ones, and `delete` for emptied ones. */
export function optionChanges(o: any, want: Record<string, string | undefined>, main: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {}, del: string[] = [];
  const now = (k: string) => (o[k] !== null && typeof o[k] === 'object' && !Array.isArray(o[k]) ? withParts(o[k], {}) : k in main ? withParts(o[k], {}, main[k]) : text(o[k]));
  for (const [k, v] of Object.entries(want)) {
    if (v === undefined || v === now(k)) continue;
    if (v) out[k] = v; else del.push(k);
  }
  if (del.length) out.delete = del.join(',');
  return out;
}

export const tagList = (raw: unknown) => text(raw).split(/[;,\s]+/).filter(Boolean);

export type TagColor = { bg: string; fg?: string };
/** color-map is "prod:ff0000:ffffff;test:00ff00". */
export const readColors = (style: unknown): Record<string, TagColor> => Object.fromEntries((parts(style)['color-map'] ?? '').split(';').filter(Boolean).map((x) => { const [t, bg, fg] = x.split(':'); return [t, { bg: '#' + bg, fg: fg ? '#' + fg : undefined }]; }));
export function withColor(style: unknown, tag: string, c: TagColor | null): string {
  const m = readColors(style);
  if (c) m[tag] = c; else delete m[tag];
  return withParts(style, { 'color-map': Object.entries(m).map(([t, x]) => `${t}:${x.bg.slice(1)}${x.fg ? ':' + x.fg.slice(1) : ''}`).join(';') });
}
/** Black or white, whichever reads better on the color. */
export function readable(bg: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(bg.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (l + 0.05) / 0.05 >= 1.05 / (l + 0.05) ? '#000000' : '#ffffff';
}

/** Speed limits are saved in KiB/s and shown in MiB/s. */
export const kibToMib = (x?: string) => (x && +x ? String(Math.round((+x / 1024) * 1000) / 1000) : '');
export const mibToKib = (x: string) => (x && +x ? String(Math.round(+x * 1024)) : '');

/** The rules for API tokens (token-policy). A maximum lifetime implies an end date. */
export type TokenPolicy = { max: number; expiry: boolean; privsep: boolean; fill: boolean; noExtend: boolean; extendOnNew: boolean };
export function tokenPolicy(raw: unknown): TokenPolicy {
  const p = parts(raw), yes = (k: string) => /^(1|on|yes|true)$/i.test(p[k] ?? ''), max = +(p['max-lifetime'] ?? 0) || 0;
  return { max, expiry: yes('require-expiry') || max > 0, privsep: yes('require-privilege-separation'), fill: max > 0 && yes('default-to-max-lifetime'), noExtend: yes('disallow-expiry-extension'), extendOnNew: yes('allow-extension-on-regenerate') };
}
/** A lifetime saved in seconds, in days. */
export const secToDays = (x?: string | number) => (x && +x ? String(Math.round((+x / 86400) * 1e5) / 1e5) : '');
export const daysToSec = (x: string) => (x && +x ? String(Math.round(+x * 86400)) : '');
