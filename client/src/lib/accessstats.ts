// Statistics of a node's API access log, as Proxmox counts them
// (GET /nodes/{node}/access-log/stats, Proxmox VE 9.3 and later).
import { decimal } from './format';
import { filterParams, type LogFilter } from './nodeopts';

export type Counts = { requests: number; 'client-errors': number; 'server-errors': number; unauthenticated: number };
export type TopRow = Counts & { key?: string; last: number };
export type Top = { rows: TopRow[]; others?: Partial<Counts>; tracked?: number; truncated?: boolean | number };
export type Stats = {
  total: Counts; histogram: { start: number; bucket: number; counts: Counts[] };
  'auth-ids': Top; clients: Top; 'path-groups': Top; statuses: Top;
  complete: boolean | number; stopped?: 'read-budget' | 'parse-budget' | 'damaged'; gaps?: { file: string }[];
  'dated-copies'?: string[]; 'invalid-lines': number; 'searched-back-to'?: number; since: number; until: number;
};

const STEPS = [1, 5, 10, 30, 60, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200, 86400, 172800, 604800, 2592000];
/** The length of a bar, in seconds: a round one that gives at most 100 bars. */
export const bucketFor = (seconds: number) => STEPS.find((s) => seconds / s <= 100) ?? Math.ceil(seconds / 100);

/** `oldest`: where the log starts, for "everything kept"; without it Proxmox would count its last day only. */
export function statsQuery(f: LogFilter, now: number, oldest?: number): string {
  const p = filterParams(f, now);
  if (!p.has('since') && oldest !== undefined) p.set('since', String(oldest));
  const until = Number(p.get('until') ?? Math.floor(now));
  p.set('until', String(until));
  p.set('bucket', String(bucketFor(until - Number(p.get('since') ?? until - 86400) + 1)));
  return p.toString();
}
/** A first, small question that only finds where the log starts. */
export const oldestQuery = 'since=0&top=1';

const MEANS: Record<number, string> = {
  200: 'OK', 301: 'moved', 304: 'unchanged', 400: 'wrong input', 401: 'not signed in', 403: 'no permission', 404: 'not found', 500: 'failed', 501: 'not offered',
  595: "couldn't reach the other node", 596: 'connection to the other node broke', 599: 'the other node took too long',
};
export const statusText = (k?: string) => (k === undefined ? 'unknown' : MEANS[Number(k)] ? `${k} ${MEANS[Number(k)]}` : k);

/** The three stacked parts of a bar. An unknown result counts as no known error, as in Proxmox's own counts. */
export const partsOf = (c: Counts) => ({ ok: Math.max(0, c.requests - c['client-errors'] - c['server-errors']), refused: c['client-errors'], failed: c['server-errors'] });

/** The top of the scale: a round number no smaller than n. */
export function roundUp(n: number): number {
  if (n <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(n));
  return [1, 2, 4, 5, 10].map((x) => x * p).find((x) => x >= n && x % 2 === 0)!;
}

export function share(n: number, of: number): string {
  if (!of || !n) return '0%';
  const p = (n / of) * 100;
  return p < 0.1 ? `<${decimal(0.1)}%` : p < 10 ? `${decimal(p)}%` : p > 99.9 && n < of ? `>${decimal(99.9)}%` : `${Math.round(p)}%`;
}

const at = (t: number) => new Date(t * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
/** A bar's time in words; the end is its last second, shown as the start of the next. */
export function spanText(from: number, to: number): string {
  const a = new Date(from * 1000), b = new Date((to + 1) * 1000);
  return `${at(from)} to ${a.toDateString() === b.toDateString() ? b.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : at(to + 1)}`;
}

/** What these numbers leave out, in words. */
export function coverage(s: Stats): string[] {
  const out: string[] = [], back = s['searched-back-to'] ? ` It got back to about ${at(s['searched-back-to'])}.` : '';
  if (s.stopped === 'damaged') out.push(`Counting stopped at a damaged copy of the log${s.gaps?.[0]?.file ? ` (${s.gaps[0].file})` : ''}, so older requests are missing.${back}`);
  else if (!s.complete) out.push(`The log is too long to count in one go, so only its newest part is counted.${back}`);
  if (s['dated-copies']?.length) out.push(`Older copies named by date aren't counted: ${s['dated-copies'].join(', ')}.`);
  if (s['invalid-lines']) out.push(`${s['invalid-lines'].toLocaleString()} ${s['invalid-lines'] === 1 ? "line of the log couldn't" : "lines of the log couldn't"} be read.`);
  return out;
}
