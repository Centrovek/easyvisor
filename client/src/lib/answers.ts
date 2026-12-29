// Puts right what Proxmox's answers get wrong, in one place for every page.

/**
 * Proxmox reads logs as bytes and encodes them again, so "✔" arrives as "â\x9c\x94", in its own
 * interface too. Text that was encoded once isn't valid when undone, and stays as it is.
 */
export function undoTwice(s: string): string {
  if (!/[\x80-\xff]/.test(s) || /[^\x00-\xff]/.test(s)) return s;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(s, (c) => c.charCodeAt(0))); } catch { return s; }
}

const TEXT = /\/(?:log|syslog|journal|tasks|tasks\/[^/]+\/status)(?:\?|$)/;
const STORAGES = /^(?:\/nodes\/[^/]+)?\/storage(?:\?|$)/;
const fix = (x: any): any => (typeof x === 'string' ? undoTwice(x) : x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, typeof v === 'string' ? undoTwice(v) : v])) : x);

/** `data` as it should have come: logs and tasks readable, storages always in the same order. */
export function tidy(path: string, data: any): any {
  if (TEXT.test(path)) return Array.isArray(data) ? data.map(fix) : fix(data);
  if (STORAGES.test(path) && Array.isArray(data)) return [...data].sort((a, b) => String(a.storage).localeCompare(String(b.storage)));
  return data;
}
