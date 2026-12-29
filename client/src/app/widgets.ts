// The tiles people can put on a dashboard or a page of their own: their names,
// what they show and how wide they start. Drawn by Widget.svelte.
import { SIZES, type Pin } from '../lib/mypages.svelte';

export type Dash = 'hv' | 'vm' | 'ct';
export type Info = { t: string; d: string; s: number };
export const TITLE: Record<Dash, string> = { hv: 'Hypervisors', vm: 'VMs', ct: 'Containers' };

/** The tiles of a dashboard. */
export function dashTiles(kind: Dash): Record<string, Info> {
  const one = kind === 'vm' ? 'VM' : 'container', all = kind === 'hv';
  return {
    attention: { t: 'Needs attention', d: 'Problems across the cluster, most urgent first', s: 470 },
    dcstatus: { t: 'Datacenter status', d: 'Quorum, HA, Ceph, failed tasks and version at a glance', s: 470 },
    nodes: { t: 'Nodes', d: 'One row per node with CPU, memory, guests and uptime', s: 0 },
    guests: { t: 'Guests', d: 'Running, stopped, VMs and containers', s: 230 },
    ceph: { t: 'Ceph capacity', d: 'Raw space used and placement groups', s: 230 },
    storage: { t: 'Storage', d: 'Every storage, the fullest first', s: 0 },
    tasks: { t: 'Recent tasks', d: 'Latest tasks, routine ones hidden', s: 0 },
    lcpu: { t: 'CPU now', d: all ? 'A line per node over the last minutes' : `Cores all ${one}s use together, over the last minutes`, s: 230 },
    lmem: { t: 'Memory now', d: all ? 'A line per node over the last minutes' : `Memory all ${one}s use together, over the last minutes`, s: 230 },
    lnet: { t: 'Network now', d: 'Incoming and outgoing traffic over the last minutes', s: 230 },
    ldisk: { t: 'Disk now', d: 'What guests read and write, over the last minutes', s: 230 },
    top: { t: all ? 'Busiest guests' : 'Top usage', d: 'The busiest guests by CPU, with memory, network and disk', s: 0 },
    ...(all ? {} : {
      glist: { t: TITLE[kind], d: `One row per ${one} with CPU, memory, host and uptime`, s: 0 },
      gstatus: { t: 'Status', d: 'Running, stopped, templates, HA and backups', s: 470 },
    }),
  };
}

/** The tiles for people's own pages, in groups. */
export const OWN: { h: string; tiles: Record<string, Info> }[] = [
  { h: 'Lists', tiles: {
    glist: { t: 'Guests', d: 'By tag, node or pool, or picked one by one', s: 0 },
    nodes: { t: 'Nodes', d: 'CPU, memory, guests and uptime', s: 0 },
    storage: { t: 'Storages', d: 'All, or the ones you pick', s: 0 },
    tasks: { t: 'Tasks', d: 'All, or only for the guests you pick', s: 0 },
    attention: { t: 'Needs attention', d: 'All problems, or only for the guests you pick', s: 470 },
    top: { t: 'Busiest guests', d: 'By CPU, with memory, network and disk', s: 0 },
  } },
  { h: 'Numbers and graphs', tiles: {
    lcpu: { t: 'CPU now', d: 'A live graph', s: 230 },
    lmem: { t: 'Memory now', d: 'A live graph', s: 230 },
    lnet: { t: 'Network now', d: 'A live graph', s: 230 },
    ldisk: { t: 'Disk now', d: 'A live graph', s: 230 },
    store: { t: 'Storage', d: 'How full one or a few storages are', s: 230 },
    backups: { t: 'Backups', d: 'Which guests were backed up in the last 24 hours', s: 230 },
    guests: { t: 'Number of guests', d: 'Running, stopped, VMs and containers', s: 230 },
    gstatus: { t: 'Status', d: 'Running, stopped, templates, HA and backups', s: 470 },
    dcstatus: { t: 'Datacenter status', d: 'Quorum, HA, Ceph, failed tasks and version at a glance', s: 470 },
    ceph: { t: 'Ceph capacity', d: 'Raw space used and placement groups', s: 230 },
  } },
  { h: 'Your own', tiles: {
    links: { t: 'Links and buttons', d: 'Web addresses, and start, shut down or back up your guests', s: 230 },
    note: { t: 'Note', d: 'Your own text, in Markdown', s: 310 },
  } },
];
export const ownTiles: Record<string, Info> = Object.assign({}, ...OWN.map((g) => g.tiles));
/** Tiles that are about guests, so that people can say which ones. */
export const ABOUT_GUESTS = new Set(['glist', 'tasks', 'attention', 'top', 'lcpu', 'lmem', 'lnet', 'ldisk', 'backups', 'guests', 'gstatus', 'links']);
export const isLive = (k: string) => k === 'lcpu' || k === 'lmem' || k === 'lnet' || k === 'ldisk';

// ---- the dashboards' layouts, kept in this browser as [tile, smallest width]

const LIVE: [string, number][] = [['lcpu', 230], ['lmem', 230], ['lnet', 230], ['ldisk', 230]];
export const firstLayout = (kind: Dash): [string, number][] => (kind !== 'hv'
  ? [['attention', 470], ['gstatus', 470], ...LIVE, ['glist', 0], ['top', 0], ['tasks', 0], ['nodes', 0]]
  : [['attention', 470], ['dcstatus', 470], ...LIVE, ['nodes', 0], ['storage', 0], ['guests', 230], ['ceph', 230], ['top', 0], ['tasks', 0]]);
const key = (kind: Dash) => (kind === 'hv' ? 'ev_dash_v3' : `ev_dash_v3_${kind}`);
/** Layouts saved while sizes were twelfths of the page. */
const OLD: Record<number, number> = { 3: 230, 4: 310, 6: 470, 8: 630, 12: 9999 };
export function readLayout(kind: Dash): [string, number][] {
  const known = dashTiles(kind);
  try { const l = JSON.parse(localStorage[key(kind)]); if (Array.isArray(l)) return l.map((x) => [x?.[0], OLD[x?.[1]] ?? x?.[1]] as [string, number]).filter((x) => known[x[0]] && SIZES.includes(x[1])); } catch { /* none saved, or not readable */ }
  return firstLayout(kind);
}
export const saveLayout = (kind: Dash, l: [string, number][]) => { try { localStorage[key(kind)] = JSON.stringify(l); } catch { /* private windows may refuse */ } };
/** A dashboard as it looks now, as the tiles of a page. */
export const copyOf = (kind: Dash): Pin[] => readLayout(kind).map(([k, w]) => ({ k, w, ...(kind === 'hv' ? {} : { of: kind }) }));
