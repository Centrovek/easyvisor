// The columns of lists, by what is listed: one set per type of object, so a
// guest's memory or a task's result reads the same on every page. A page says
// which columns it shows, in its own order, and adds what only it knows:
//
//   guestCols('name', 'cpu', ['uptime', { adv: true }], { label: 'Backup', get: … })
//
// How a column is worked out, whether search looks at it, and where it stands
// on a card are decided here.
import { guestPicture } from '../lib/guestpicture.svelte';
import { allGuests, isOff, type Res } from '../lib/cluster.svelte';
import { taskOk } from '../lib/api';
import { guestCell, ofGuest } from '../lib/logview.svelte';
import { ago, decimal, duration, pct, size, taskName } from '../lib/format';
import { said } from '../lib/lang';
import { kindName } from '../lib/storageview';
import { holdsCell, kindCell, promisedCell, spaceCell } from './storagecells';
import type { Cell, Col } from './tiles';

type Set<R> = Record<string, Col<R>>;
type Pick<R, S> = (keyof S & string) | [keyof S & string, Partial<Col<R>>] | Col<R> | false | null | undefined;
/** Chooses from a set. `of` finds the object in a row that holds more than the object. */
export function choose<R, O, S extends Set<O>>(set: S, of: (r: R) => O, picks: Pick<R, S>[]): Col<R>[] {
  const from = ({ get, sort, dot, pic, ...rest }: Col<O>): Col<R> => ({ ...rest, get: (r) => get(of(r)), sort: sort && ((r) => sort(of(r))), pic: pic && ((r) => pic(of(r))), dot: dot && ((r) => dot(of(r))) });
  return picks.flatMap((p): Col<R>[] => (!p ? [] : typeof p === 'string' ? [from(set[p])] : Array.isArray(p) ? [{ ...from(set[p[0]]), ...p[1] }] : [p]));
}

/** A share in percent with its bar; right after a restart Proxmox can give a negative one. The processor's bar never turns red: being busy is no fault. */
const share = (v: number, max: number, calm = false): Cell => { const p = Math.max(0, pct(v, max)); return [`${p}%`, { bar: { value: p, max: 100, ...(calm ? { warn: 101, bad: 101 } : {}) } }]; };

// ---- guests ----------------------------------------------------------------------

const on = (g: Res) => g.status === 'running';
export const GUEST = {
  name: { label: 'Name', get: (g) => ({ obj: { r: g }, id: 'adv' }), sort: (g) => g.name ?? String(g.vmid), pic: guestPicture },
  type: { label: 'Type', says: 'type', get: (g) => (g.type === 'qemu' ? 'VM' : 'Container'), card: 'tag' },
  cpu: { label: 'CPU', says: 'cpu', get: (g) => on(g) && !!g.maxmem && share(g.cpu ?? 0, 1, true), sort: (g) => (on(g) ? g.cpu ?? 0 : -1), once: true, card: 'body' },
  memory: { label: 'Memory', get: (g) => (on(g) ? !!g.maxmem && [`${size(g.mem)} of ${size(g.maxmem)}`, { bar: { value: g.mem ?? 0, max: g.maxmem } }] : size(g.maxmem)), sort: (g) => g.mem ?? 0, card: 'body' },
  /** The same as a percentage, for narrow tiles and for comparing guests. */
  memoryShare: { label: 'Memory', get: (g) => on(g) && !!g.maxmem && share(g.mem ?? 0, g.maxmem), sort: (g) => pct(g.mem ?? 0, g.maxmem ?? 0), card: 'body' },
  disk: { label: 'Disk', get: (g) => (g.type === 'lxc' && g.maxdisk ? `${size(g.disk)} of ${size(g.maxdisk)}` : size(g.maxdisk)), sort: (g) => g.maxdisk ?? 0, card: 'body' },
  node: { label: 'Hypervisor', says: 'node', get: (g) => ({ obj: { node: g.node } }), search: true, card: 'sub' },
  uptime: { label: 'Uptime', get: (g) => (on(g) ? duration(g.uptime) : g.template ? 'template' : g.status === 'unknown' ? 'state unknown' : 'stopped'), sort: (g) => (on(g) ? g.uptime ?? 0 : -1), mute: true, hideNarrow: true, card: 'body' },
  ha: { label: 'HA', get: (g) => said(g.hastate), adv: true, card: 'body' },
  tags: { label: 'Tags', says: 'tags', get: (g) => (g.tags ?? '').split(/[;,]/).filter(Boolean).join(', '), search: true, adv: true, card: 'body' },
} satisfies Set<Res>;
export const guestCols = (...picks: Pick<Res, typeof GUEST>[]) => choose(GUEST, (g: Res) => g, picks);
/** The page of a guest, for a row's link. */
export const guestPage = (g: { type: string; vmid?: number }) => `${g.type === 'qemu' ? 'vm' : 'ct'}/${g.vmid}`;

// ---- nodes -----------------------------------------------------------------------

const up = (n: Res) => n.status === 'online' && !!n.maxmem;
export const NODE = {
  name: { label: 'Node', get: (n) => ({ obj: { r: n } }), sort: (n) => String(n.node) },
  cpu: { label: 'CPU', says: 'nodeCpu', get: (n) => up(n) && share(n.cpu ?? 0, 1, true), sort: (n) => n.cpu ?? 0, once: true, card: 'body' },
  memory: { label: 'Memory', says: 'mem', get: (n) => up(n) && share(n.mem ?? 0, n.maxmem!), sort: (n) => pct(n.mem ?? 0, n.maxmem ?? 0), card: 'body' },
  guests: { label: 'Guests', says: 'count', get: (n) => allGuests().filter((g) => g.node === n.node && !g.template).length, hideNarrow: true },
  uptime: { label: 'Uptime', get: (n) => (isOff(n) ? 'offline' : n.status !== 'online' ? 'state unknown' : !!n.uptime && duration(n.uptime)), sort: (n) => n.uptime ?? 0, mute: true, hideNarrow: true },
} satisfies Set<Res>;
export const nodeCols = (...picks: Pick<Res, typeof NODE>[]) => choose(NODE, (n: Res) => n, picks);

// ---- tasks -----------------------------------------------------------------------

export type TaskRow = { upid: string; node?: string; type: string; id?: string; user?: string; starttime: number; endtime?: number; status?: string };
/** Running, fine or failed. */
const taskDot = (t: TaskRow) => (!t.endtime && !t.status ? 'u' as const : !t.status || taskOk(t.status) ? '' as const : 'b' as const);
const seconds = (t: TaskRow) => (t.endtime ?? Date.now() / 1000) - t.starttime;
const took = (s: number) => (s < 60 ? `${Math.max(1, Math.round(s))} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${decimal(s / 3600, 1, 1)} h`);
export const TASK = {
  /** What it did, and to what unless that is a guest: `guest` has those. The dot says how it went, for lists without a result. */
  name: { label: 'Task', get: (t) => [{ dot: taskDot(t), text: taskName(t.type) }, !!t.id && !ofGuest(t) && { text: t.id, tone: 'mute' }] },
  guest: { label: 'Guest', get: guestCell, search: true },
  /** Only what it did, on the page of the thing it was done to. */
  what: { label: 'Task', get: (t) => ({ dot: taskDot(t), text: taskName(t.type) }) },
  when: { label: 'When', get: (t) => ({ text: ago(t.starttime), title: new Date(t.starttime * 1000).toLocaleString() }), sort: (t) => t.starttime, mute: true },
  node: { label: 'Node', says: 'node', get: (t) => ({ obj: { node: t.node } }), search: true },
  user: { label: 'User', get: (t) => t.user, search: true },
  took: { label: 'Took', get: (t) => took(seconds(t)), sort: seconds },
  result: { label: 'Result', get: (t) => (taskDot(t) === 'u' ? 'running' : t.status || 'OK'), search: true, card: 'body' },
  upid: { label: 'UPID', get: (t) => `${t.upid.slice(0, 28)}…`, mono: true, adv: true },
} satisfies Set<TaskRow>;
export const taskCols = (...picks: Pick<any, typeof TASK>[]) => choose(TASK, (t: any): TaskRow => t, picks);

// ---- storage ---------------------------------------------------------------------

/** A storage as lists show it, whichever of Proxmox's lists it comes from. */
export type StoreRow = { storage: string; type: unknown; content?: unknown; used?: number; total?: number; free?: number; /** it answers here */ up: boolean; /** turned off on purpose */ off?: boolean; /** what guests were promised; false when that can't be seen */ promised?: number | false };
export const STORE = {
  name: { label: 'Name', get: (s) => [{ dot: s.off ? 'o' : s.up ? '' : 'b', text: s.storage, strong: true, title: s.up || s.off ? undefined : 'Not reachable' }, !!s.off && { chip: 'off' }], sort: (s) => s.storage },
  kind: { label: 'Kind', get: (s) => kindCell(s.type), sort: (s) => kindName(s.type), search: true },
  space: { label: 'Space', get: (s) => (s.off ? { text: 'turned off', tone: 'mute' } : s.up ? spaceCell(s.used ?? 0, s.total ?? 0, s.free ?? 0) : { text: 'not reachable', tone: 'bad' }), sort: (s) => s.free ?? 0, card: 'body' },
  holds: { label: 'Holds', get: (s) => holdsCell(s.content), card: 'body' },
  promised: { label: 'Promised', get: (s) => s.promised !== false && promisedCell(s.promised ?? 0, s.total ?? 0), sort: (s) => s.promised || 0, card: 'body', hideNarrow: true },
} satisfies Set<StoreRow>;
export const storeCols = <R>(of: (r: R) => StoreRow, ...picks: Pick<R, typeof STORE>[]) => choose(STORE, of, picks);
