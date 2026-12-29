// HA rules and the armed state, as text. Pure, so it can be tested; the forms
// are in haforms.ts.

/** "pve1:2,pve2" as nodes with a priority (0 when not given), and back. */
export const readPrio = (raw: unknown): [string, string][] => String(raw ?? '').split(',').filter(Boolean).map((x) => { const [n, p] = x.split(':'); return [n, p ?? '']; });
export const buildPrio = (ns: string[], prio: (n: string) => string) => ns.map((n) => (+prio(n) ? `${n}:${+prio(n)}` : n)).join(',');

export type Armed = { state: 'armed' | 'standby' | 'disarming' | 'disarmed'; mode?: string } | null;
/** Null where Proxmox is too old to say. */
export function armed(status: any[]): Armed {
  const f = status.find((s) => s.type === 'fencing');
  return f?.['armed-state'] ? { state: f['armed-state'], mode: f.resource_mode ?? f['resource-mode'] } : null;
}
export const armedText = (a: NonNullable<Armed>) => (a.state === 'disarmed' ? `off (guests ${a.mode === 'ignore' ? 'handled by hand' : 'frozen'})` : a.state === 'disarming' ? 'turning off…' : a.state === 'standby' ? 'ready' : 'on');

export type Fencing = 'watchdog' | 'hardware' | 'both';
/** How HA makes sure a failed node is really off (datacenter.cfg). Proxmox leaves it out when it is the default, and also for users without Sys.Audit, so ask only for those who have it. */
export const fencing = (options: any): Fencing | null => (options ? options.fencing || 'watchdog' : null);
export const FENCING: Record<Fencing, string> = { watchdog: 'restarts itself (watchdog)', hardware: 'is switched off by a device (experimental)', both: 'restarts itself, or a device switches it off (experimental)' };

const CRS: Record<string, string> = { basic: 'counts guests', static: 'by the CPU and memory guests are given', dynamic: 'by the CPU and memory guests use' };
export const crsText = (crs: Record<string, string>) => `${CRS[crs.ha || 'basic'] ?? crs.ha}${crs['ha-auto-rebalance'] === '1' ? ', rebalances by itself' : ''}`;
