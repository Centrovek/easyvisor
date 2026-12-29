// Keeps the last half hour of usage up to date while something on the page
// shows it (lib/livestats.ts has the figures). Nothing is asked otherwise.
import { untrack } from 'svelte';
import { ApiError, currentTicket, get, opt, PATIENCE, poll, ticketUser } from './api';
import { LiveStats, STEP, type Metric } from './livestats';

export const WINDOWS = [5, 10, 30];
const KEY = 'ev_live_minutes';
const saved = () => { try { const n = +localStorage[KEY]; return WINDOWS.includes(n) ? n : 10; } catch { return 10; } };

export const stats = new LiveStats();
/** `tick` changes with every new reading: read it to follow `stats`. */
export const feed = $state({
  tick: 0, minutes: saved(), paused: false, /** the last try got no answer */ failed: false,
  /** Proxmox's 10-second history, or (without the right to it) only what is seen while the page is open. */ from: '' as '' | 'history' | 'list',
});

/** Proxmox's 10-second readings: the last `seconds` of them, or everything after `since`. The clock is the node's, never the browser's. */
export async function recorded(ask: { seconds: number } | { since: number }, node?: string): Promise<Metric[]> {
  const of = node ? `&node-list=${node}` : '';
  let since: number;
  if ('since' in ask) since = ask.since;
  else {
    const last = (await get<{ data: Metric[] }>(`/cluster/metrics/export${node ? '?' + of.slice(1) : ''}`)).data;
    if (!last.length) return [];
    since = Math.max(...last.map((m) => m.timestamp)) - ask.seconds - 4 * STEP; // a little more: traffic needs a reading before, and nodes report at different moments
  }
  return (await get<{ data: Metric[] }>(`/cluster/metrics/export?history=1&start-time=${Math.max(0, Math.floor(since))}${of}`)).data;
}
/** Not allowed (403), or a Proxmox without this history: asking again won't help. */
export const never = (e: unknown) => e instanceof ApiError && [400, 403, 404, 501].includes(e.status);

let users = 0, stop: (() => void) | undefined, busy = false, user = '';
/** How far back `stats` was filled. */
let filled = 0;

async function run() {
  if (busy) return;
  busy = true;
  try {
    const me = ticketUser(currentTicket() ?? '');
    if (me !== user) { stats.clear(); filled = 0; feed.from = ''; user = me; }
    if (feed.from !== 'list') {
      const want = feed.minutes;
      try {
        const got = await recorded(filled >= want ? { since: stats.since() } : { seconds: want * 60 });
        if (feed.from === '') stats.clear(); // what the cluster list gave has the browser's clock
        stats.addMetrics(got);
        filled = Math.max(filled, want);
        feed.from = 'history';
      } catch (e) {
        if (!never(e)) throw e;
        feed.from = 'list';
        stats.clear();
      }
    }
    if (feed.from === 'list') stats.addList(await get<any[]>('/cluster/resources'), Date.now() / 1000);
    feed.failed = false;
    feed.tick++;
  } catch { feed.failed = true; }
  finally {
    busy = false;
    if (users && !feed.paused && feed.from === 'history' && !feed.failed && filled < feed.minutes) run(); // a longer time was picked meanwhile
  }
}

/** Follow the figures for as long as a tile shows them. Returns a function that stops it. */
export const follow = () => untrack(start);
function start(): () => void {
  if (!users++) {
    if (feed.from === 'list') { feed.from = ''; filled = 0; } // the user may have more rights by now
    if (!feed.paused) run();
    stop = poll(() => { if (!feed.paused) run(); }, STEP * 1000);
  }
  return () => { if (!--users) { stop?.(); stop = undefined; feed.paused = false; } };
}
export function setMinutes(n: number) {
  feed.minutes = n;
  try { localStorage[KEY] = String(n); } catch {}
  if (!feed.paused && feed.from !== 'list') run();
}
/** Hold the graphs still. Going on fills in what was missed, as far as Proxmox still has it. */
export function pause(on: boolean) {
  feed.paused = on;
  if (!on) run();
}

/** Read one node's or guest's state every 2 seconds. Proxmox's own page does so every second. Returns a function that stops it. */
export function pulse(path: string, on: (s: any) => void): () => void {
  let off = false, waiting = false;
  const ask = async () => {
    if (waiting) return;
    waiting = true;
    const s = await opt(path, PATIENCE);
    waiting = false;
    if (s && !off) on(s);
  };
  ask();
  const end = poll(ask, 2000);
  return () => { off = true; end(); };
}
