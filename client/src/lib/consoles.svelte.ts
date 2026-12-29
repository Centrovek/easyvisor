// The console dock's state.
//
// Each console is the stock xterm.js or noVNC page (/?console=...) in an
// iframe. Iframes are never moved or reordered in the page, because that
// would reconnect them: the dock lays them out with CSS order and sizes
// only, so `open` is append-only apart from removals.
//
// Layout: a grid of groups, `cols` across and `rows` down (up to MAXG in all);
// group g sits at row floor(g / cols), column g % cols. Tasks is a tab too,
// always first in its group. Limits: every column keeps 40 terminal columns,
// every row keeps 5 terminal rows.

import { currentTicket, ticketUser } from './api';
import { phone } from './phone.svelte';
import { newKeep, nodeKeeps, type Keep } from './keep';

export type ConsoleKind = 'shell' | 'lxc' | 'kvm';
export interface Console {
  id: string;
  kind: ConsoleKind;
  node: string;
  vmid?: number;
  label: string;
  side: number;
  /** A command to type into the shell once it's ready (not run: the person presses Enter). Not saved. */
  run?: string;
  /** A shell the node's agent keeps when this window closes, and how it ends then. */
  keep?: Keep;
  lock?: { cols: number; rows: number } | null;
  popped?: boolean;
}

export const MAXG = 12;
export const SEP = 6;
export const STRIP = 30;
const KEY = 'ev_dock';

type Saved = { open: Console[]; cols: number; rows: number; csz: number[]; rsz: number[]; tside: number; height: number; /** only its tabs show; kept for phones, where it would cover the page otherwise */ min?: boolean;
  /** Before grids: one direction only. */ mode?: 'single' | 'side' | 'stack'; n?: number; sizes?: number[] };
const saved: Partial<Saved> = (() => {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) ?? '{}');
    if (s.cols == null && s.mode) { // layout saved before grids
      s.cols = s.mode === 'side' ? s.n : 1; s.rows = s.mode === 'stack' ? s.n : 1;
      s.csz = s.mode === 'side' ? s.sizes : [1]; s.rsz = s.mode === 'stack' ? s.sizes : [1];
    }
    return s;
  } catch { return {}; }
})();

export const dock = $state({
  open: (saved.open ?? []).map((c) => ({ ...c, popped: false })) as Console[],
  cols: saved.cols ?? 1,
  rows: saved.rows ?? 1,
  n: (saved.cols ?? 1) * (saved.rows ?? 1),
  csz: saved.csz ?? [1],
  rsz: saved.rsz ?? [1],
  tside: saved.tside ?? 0,
  act: [] as (string | null)[],
  cur: 'tasks' as string,
  fs: null as string | null,
  maxed: false,
  min: phone.on && !!saved.min,
  height: saved.height ?? 260,
  /** The dock's real height on screen (tabs and grip included), so pages can leave room for it. */
  px: 0,
});

export function save() {
  const s: Saved = { open: dock.open.map(({ popped: _p, run: _r, ...c }) => c), cols: dock.cols, rows: dock.rows, csz: dock.csz, rsz: dock.rsz, tside: dock.tside, height: dock.height, min: dock.min };
  sessionStorage.setItem(KEY, JSON.stringify(s));
}

/** The stock console page for a console. */
export function consoleUrl(c: Pick<Console, 'kind' | 'node' | 'vmid' | 'label'>): string {
  const node = encodeURIComponent(c.node);
  if (c.kind === 'kvm') return `/?console=kvm&novnc=1&vmid=${c.vmid}&vmname=${encodeURIComponent(c.label)}&node=${node}&resize=scale`;
  if (c.kind === 'lxc') return `/?console=lxc&xtermjs=1&vmid=${c.vmid}&vmname=${encodeURIComponent(c.label)}&node=${node}`;
  return `/?console=shell&xtermjs=1&node=${node}`;
}

export const sideOf = (id: string) => (id === 'tasks' ? dock.tside : dock.open.find((c) => c.id === id)?.side);

/** Keep each group's active tab valid after anything changes. */
export function fixAct() {
  for (const c of dock.open) if (c.side >= dock.n) c.side = dock.n - 1;
  if (dock.tside >= dock.n) dock.tside = dock.n - 1;
  const act: (string | null)[] = [];
  for (let s = 0; s < dock.n; s++) {
    const ids = [...(dock.tside === s ? ['tasks'] : []), ...dock.open.filter((c) => c.side === s && !c.popped).map((c) => c.id)];
    act[s] = ids.includes(dock.act[s] ?? '') ? dock.act[s] : ids[ids.length - 1] ?? null;
  }
  dock.act = act;
  if (dock.cur !== 'tasks' && !dock.open.some((c) => c.id === dock.cur && !c.popped)) {
    const v = dock.open.filter((c) => !c.popped);
    dock.cur = v.length ? v[v.length - 1].id : 'tasks';
  }
  if (dock.fs && !dock.open.some((c) => c.id === dock.fs)) dock.fs = null;
  if (dock.csz.length !== dock.cols) dock.csz = Array(dock.cols).fill(1 / dock.cols);
  if (dock.rsz.length !== dock.rows) dock.rsz = Array(dock.rows).fill(1 / dock.rows);
}

export function select(id: string) {
  const s = sideOf(id);
  if (s == null) return;
  if (dock.fs && dock.fs !== id) dock.fs = null;
  dock.act[s] = id;
  dock.cur = id;
  dock.min = false;
}

export function move(id: string, side: number) {
  const from = sideOf(id);
  if (from == null || from === side) return;
  if (id === 'tasks') dock.tside = side;
  else dock.open.find((c) => c.id === id)!.side = side;
  if (dock.act[from] === id) dock.act[from] = null;
  dock.act[side] = id;
  dock.cur = id;
  fixAct();
  save();
}

/** The first free of "name 1", "name 2"…; the first console of a guest is just "name". */
export function freeLabel(base: string, numbered: boolean, taken: string[]): string {
  for (let i = 1; ; i++) {
    const l = i > 1 || numbered ? `${base} ${i}` : base;
    if (!taken.includes(l)) return l;
  }
}

/** Open a new console in the dock (in the group you're working in). A shell is a kept one where the agent can do that. */
export function openConsole(c: { kind: ConsoleKind; node: string; vmid?: number; label?: string; run?: string; keep?: Keep }, side?: number) {
  const base = c.kind === 'shell' ? `${c.node} · shell` : (c.label ?? String(c.vmid));
  const label = freeLabel(base, c.kind === 'shell', dock.open.map((x) => x.label));
  const s = side ?? (dock.n > 1 ? sideOf(dock.cur) ?? 0 : 0);
  const con: Console = { id: Math.random().toString(36).slice(2, 8), kind: c.kind, node: c.node, vmid: c.vmid, label, side: s, run: c.run,
    keep: c.keep ?? (c.kind === 'shell' && ticketUser(currentTicket() ?? '') === 'root@pam' && nodeKeeps(c.node) ? newKeep() : undefined) };
  dock.open.push(con);
  fixAct();
  select(con.id);
  save();
  return con;
}

export function removeConsole(id: string) {
  const i = dock.open.findIndex((c) => c.id === id);
  if (i >= 0) dock.open.splice(i, 1);
  for (let s = 0; s < dock.act.length; s++) if (dock.act[s] === id) dock.act[s] = null;
  if (dock.cur === id) dock.cur = 'tasks';
  fixAct();
  save();
}

/** Set the grid to `cols` × `rows`. Tabs keep their row and column where it
 *  still exists (else the nearest), and empty new cells take a tab from the
 *  fullest group. Sizes even out along an axis whose count changed. */
export function setGrid(cols: number, rows: number) {
  dock.fs = null;
  cols = Math.max(1, cols);
  rows = Math.max(1, rows);
  while (cols * rows > MAXG) cols >= rows ? cols-- : rows--;
  const oc = dock.cols;
  const remap = (g: number) => Math.min(Math.floor(g / oc), rows - 1) * cols + Math.min(g % oc, cols - 1);
  for (const c of dock.open) c.side = remap(c.side);
  dock.tside = remap(dock.tside);
  const act: (string | null)[] = [];
  dock.act.forEach((id, g) => { const ng = remap(g); if (id && !act[ng]) act[ng] = id; });
  dock.act = act;
  if (cols !== dock.cols) dock.csz = Array(cols).fill(1 / cols);
  if (rows !== dock.rows) dock.rsz = Array(rows).fill(1 / rows);
  dock.cols = cols;
  dock.rows = rows;
  dock.n = cols * rows;
  for (let g = 0; g < dock.n; g++) {
    if (dock.tside === g || dock.open.some((c) => c.side === g && !c.popped)) continue;
    const donor = Array.from({ length: dock.n }, (_, j) => dock.open.filter((c) => c.side === j && !c.popped)).sort((x, y) => y.length - x.length)[0];
    if (donor && donor.length > 1) donor[donor.length - 1].side = g;
  }
  fixAct();
  save();
}

fixAct();
