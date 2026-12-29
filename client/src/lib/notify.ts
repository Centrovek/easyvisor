// Notification destinations and rules, as Proxmox stores them. Pure, so it can
// be tested; the forms are in notifyforms.ts.
import { base64 } from './certs';
import type { Params } from './api';

type Want = string | string[] | undefined;
const arr = (x: unknown): string[] => (x === undefined || x === null || x === '' ? [] : ([] as unknown[]).concat(x as any).map(String));
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** What to send so that the saved settings `o` become `want`: only what differs, and a list of what to remove. */
export function notifyChanges(o: any, want: Record<string, Want>, defaults: Record<string, string> = {}): Params {
  const out: Params = {}, del: string[] = [];
  for (const [k, v] of Object.entries(want)) {
    if (v === undefined) continue;
    const old = arr(o[k]), next = arr(v);
    if (same(old, next) || (!old.length && typeof v === 'string' && v === defaults[k])) continue;
    if (next.length) out[k] = v; else del.push(k);
  }
  if (del.length) out.delete = del;
  if (Object.keys(out).length && o.digest) out.digest = o.digest;
  return out;
}

/** Text of a webhook's body or header, which is stored in base64. */
export const fromB64 = (s: unknown) => { try { return new TextDecoder().decode(Uint8Array.from(atob(String(s ?? '')), (c) => c.charCodeAt(0))); } catch { return ''; } };
const entry = (raw: string) => { const name = raw.match(/(?:^|,)name=([^,]*)/)?.[1] ?? '', value = raw.match(/(?:^|,)value=([^,]*)/)?.[1]; return { name, value }; };

/** "name: value" lines from Proxmox's list. A secret comes without its value. */
export const pairLines = (l: unknown) => arr(l).map(entry).map((e) => `${e.name}: ${e.value === undefined ? '' : fromB64(e.value)}`).join('\n');
/** Back to Proxmox's list. A line with a name only keeps the value that is stored. */
export const linePairs = (text: string): string[] => text.split('\n').map((x) => x.trim()).filter(Boolean).map((x) => {
  const i = x.indexOf(':'), name = (i < 0 ? x : x.slice(0, i)).trim(), value = i < 0 ? '' : x.slice(i + 1).trim();
  return value ? `name=${name},value=${base64(value)}` : `name=${name}`;
});
export const pairCheck = (stored: string[] | null) => (x: string): string | undefined => {
  for (const l of x.split('\n').map((y) => y.trim()).filter(Boolean)) {
    const i = l.indexOf(':'), name = i < 0 ? l : l.slice(0, i).trim();
    if (!/^[A-Za-z0-9_-]+$/.test(name)) return 'One per line, like name: value.';
    if ((i < 0 || !l.slice(i + 1).trim()) && !stored?.includes(name)) return `${name} needs a value.`;
  }
};
export const pairNames = (l: unknown) => arr(l).map((x) => entry(x).name);

export const EVENTS: Record<string, string> = { vzdump: 'Backups', fencing: 'Node fenced', replication: 'Replication', 'package-updates': 'Updates available', prune: 'Old backups removed', gc: 'Garbage collection', verify: 'Backup checks', sync: 'Sync', acme: 'Certificates', system: 'System', 'system-mail': 'System mail' };
export const SEVERITY: [string, string][] = [['info', 'info'], ['notice', 'notice'], ['warning', 'warning'], ['error', 'error'], ['unknown', 'unknown']];

/** A rule's event types, and any other field conditions, which stay as text. */
export function readFields(raw: unknown) {
  const all = arr(raw), types = all.filter((x) => x.startsWith('exact:type='));
  // several type conditions must all hold, which one list can't say: leave those as text
  return types.length > 1 ? { events: [], other: all } : { events: types.flatMap((x) => x.slice(11).split(',')).filter(Boolean), other: all.filter((x) => !types.includes(x)) };
}
export const buildFields = (events: string[], other: string) => [...(events.length ? [`exact:type=${events.join(',')}`] : []), ...other.split('\n').map((x) => x.trim()).filter(Boolean)];
export const fieldCheck = (x: string) => (x.split('\n').every((l) => !l.trim() || /^(exact|regex):[A-Za-z0-9_-]+=.+$/.test(l.trim())) ? undefined : 'Like exact:hostname=pve1 or regex:hostname=^pve.');

export function ruleText(m: any): string {
  if (m.expression) return 'Own expression';
  const { events, other } = readFields(m['match-field']);
  const sev = arr(m['match-severity']).join(', '), cal = arr(m['match-calendar']).join(', ');
  return [events.map((t) => EVENTS[t] ?? t).join(', ') || (other.length ? '' : 'Everything'), other.join('; '), sev && `severity ${sev}`, cal && `during ${cal}`].filter(Boolean).join(' · ');
}
