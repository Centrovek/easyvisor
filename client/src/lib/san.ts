// Storage area networks: LUNs, their paths, and which nodes see them. Pure
// helpers, so they can be tested. Needs Proxmox VE 9.3.
import type { Vals } from './form.svelte';

export type Health = 'optimal' | 'degraded' | 'failed' | 'missing' | 'unknown';
export const HEALTH: Record<string, [dot: string, text: string]> = {
  optimal: ['', 'all paths work'], degraded: ['w', 'some paths are down'], failed: ['b', 'no path works'], missing: ['b', 'not found'], unknown: ['o', 'no report'],
};
export const health = (s: string | undefined) => HEALTH[s ?? 'unknown'] ?? HEALTH.unknown;

/** "2 of 4 paths", counting against what there should be if that's more than there is. */
export function paths(x: any): string {
  const of = Math.max(x?.['paths-total'] ?? 0, x?.['paths-expected'] ?? 0);
  return of ? `${x['paths-active'] ?? 0} of ${of} path${of === 1 ? '' : 's'}` : '';
}
export const MULTI: Record<string, string> = { none: 'no', pending: 'being set up', storage: 'by its storage', manual: 'by its entry', unmanaged: 'set up outside Proxmox', native: 'by NVMe itself' };
export const usedBy = (l: any): string =>
  l['used-by-storage'] ? `storage ${l['used-by-storage']}` : l['used-by-guest'] ? `VM ${l['used-by-guest']}` : l.vgname ? `volume group ${l.vgname}` : l['used-by-process'] ? l['used-by-process'] : l.usage === 'unused' ? 'free' : l.detail ?? (l.usage === 'lvm' ? 'LVM' : 'in use');

export const wwidCheck = (x: string) => (/^(?!-|[0-9]+:-?[0-9])[a-zA-Z0-9._:-]+$/.test(x) ? undefined : "This isn't a WWID.");
export const aliasCheck = (x: string) => (/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(x) ? undefined : 'Letters, digits, . _ - only.');
/** What to send for a multipath entry; `old` is the entry being changed. */
export function entryParams(v: Vals, all: string[], old?: any): Record<string, string> {
  const nodes = v.allnodes ? '' : all.filter((n) => v['n_' + n]).join(',');
  if (!v.allnodes && !nodes) throw new Error('Pick at least one node.');
  const want: Record<string, string> = { alias: v.alias, 'no-path-retry': v.retry === 'n' ? v.tries : v.retry, 'paths-expected': v.expected, nodes };
  const out: Record<string, string> = {}, drop: string[] = [];
  for (const [k, x] of Object.entries(want)) if (x) out[k] = x; else if (old?.[k] !== undefined && old[k] !== '') drop.push(k);
  if (drop.length) out.delete = drop.join(',');
  if (old?.digest) out.digest = old.digest;
  return out;
}
