// The log dialog: one task's log (live while it runs, with a way to stop it),
// or any other list of lines, such as the last replication run.
import { get, opt, write } from './api';
import { allGuests } from './cluster.svelte';
import { taskName } from './format';
import { ask } from './confirm.svelte';
import { act } from './editors';

export type Task = { upid: string; node: string; type: string; id?: string; user: string; starttime: number; endtime?: number; status?: string };
export type LogSpec = {
  title: string; sub?: string; file: string;
  /** The lines from `start` on. */
  lines: (start: number) => Promise<string[]>;
  /** For a task: whether it still runs, and how it ended. */
  state?: () => Promise<{ running: boolean; status?: string } | null>;
  stop?: () => void;
};
export const logview = $state<{ spec: LogSpec | null }>({ spec: null });
export const closeLog = () => { logview.spec = null; };

const PAGE = 5000;
/** Every line from `start` on. Proxmox answers a task without output with the one line "no content". */
export async function readLines(path: string, start: number, fetch: (p: string) => Promise<{ n: number; t: string }[] | null> = opt): Promise<string[]> {
  const out: string[] = [];
  for (;;) {
    const l = await fetch(`${path}?start=${start + out.length}&limit=${PAGE}`);
    if (!l) return out;
    out.push(...l.map((x) => x.t).filter((t, i) => !(t === 'no content' && l.length === 1 && i === 0)));
    if (l.length < PAGE) return out;
  }
}

export const taskGuest = (t: { id?: string }) => { const g = t.id ? allGuests().find((x) => String(x.vmid) === t.id) : undefined; return g ? `${g.name} (${t.id})` : t.id ?? ''; };

/** Tasks about a guest carry its number; the others name a service, a disk or nothing. */
export const ofGuest = (t: { id?: string }) => /^\d+$/.test(t.id ?? '');
/** That guest for a list's Guest column: name and number, or only the number once it is removed. */
export const guestCell = (t: { id?: string }) => ofGuest(t) && (allGuests().some((x) => String(x.vmid) === t.id) ? { obj: { vmid: t.id! }, id: true } : t.id!);

export function openTaskLog(t: Task) {
  const base = `/nodes/${t.node}/tasks/${encodeURIComponent(t.upid)}`;
  const title = `${taskName(t.type)}${t.id ? ' · ' + taskGuest(t) : ''}`;
  logview.spec = {
    title, sub: `${t.node} · ${t.user} · ${new Date(t.starttime * 1000).toLocaleString()}`,
    file: `task-${t.node}-${t.type}-${new Date(t.starttime * 1000).toISOString().slice(0, 19).replace(/:/g, '')}.log`,
    lines: (start) => readLines(base + '/log', start),
    state: async () => {
      const s = await opt<any>(base + '/status');
      return s && { running: s.status === 'running', status: s.exitstatus };
    },
    stop: async () => {
      if (await ask({ level: 'quick', title: `Stop “${title}”?`, body: t.type === 'csinstall' ? 'The container it is making is removed. That can take a few minutes, and shows in Tasks.' : 'What it already did stays. A stopped move, restore or backup can leave unfinished files behind.', ok: 'Stop task', danger: true })) act('Stop the task', () => write('DELETE', base), false);
    },
  };
}

export const openLog = (title: string, path: string, file: string, sub = '') => {
  logview.spec = { title, sub, file, lines: async (start) => (start ? [] : (await get<{ n: number; t: string }[]>(`${path}?limit=${PAGE}`)).map((x) => x.t).filter((x) => x !== 'no content')) };
};

/** What changed in a waiting update. The node fetches it from the package's repository, which can take a moment. */
export const openChangelog = (node: string, p: { Package: string; Version?: string; OldVersion?: string }) => {
  logview.spec = { title: `What's new in ${p.Package}`, sub: `${node} · ${p.OldVersion || 'new'} → ${p.Version ?? ''}`, file: `changelog-${p.Package}.txt`,
    lines: async (start) => {
      if (start) return [];
      let text = '';
      try { text = await get<string>(`/nodes/${node}/apt/changelog?name=${encodeURIComponent(p.Package)}${p.Version ? `&version=${encodeURIComponent(p.Version)}` : ''}`); }
      catch { throw new Error(`${node} couldn't get the changelog. Not every repository has them, and the node needs internet access.`); }
      return String(text ?? '').trimEnd().split('\n');
    },
  };
};

/** `next` is where the page after this one starts, or null when there is none. */
export type Older = { tasks: Task[]; next: number | null };
/** One page of finished tasks from every node given, newest first, all before `until`. Routine ones are included. */
export async function olderTasks(nodes: string[], until: number, limit = 200): Promise<Older> {
  const per = await Promise.all(nodes.map(async (n) => (await opt<Task[]>(`/nodes/${n}/tasks?source=archive&limit=${limit}&until=${Math.floor(until)}`)) ?? []));
  const r = mergeOlder(per, limit);
  // a whole page within one second: step past it, or the next page is the same again
  return r.next !== null && r.next >= until ? { ...r, next: until - 1 } : r;
}
/**
 * Nodes go back a different distance in one page. Only the span every full page
 * covers is kept, so nothing between a busy node's tasks is skipped.
 */
export function mergeOlder(per: Task[][], limit: number): Older {
  const full = per.filter((l) => l.length >= limit);
  const from = Math.max(0, ...full.map((l) => Math.min(...l.map((t) => t.starttime))));
  return { tasks: per.flat().filter((t) => t.starttime >= from).sort((a, b) => b.starttime - a.starttime), next: full.length ? from : null };
}
