// Shells that outlive their window. The
// agent on the node holds the shell; this is what Easyvisor types and says
// about it. No API calls here, so it can be tested.
import { AGENT_PATH, agentLine, older } from './agentproto';

/** How a kept shell ends after its window closes: after `secs`, and with `wait` not while something started in it still runs. */
export type Keep = { id: string; secs: number; wait: boolean };
/** A kept shell as the agent lists it. Times are the node's clock; `closed` is null while a window shows it. */
export type KeptShell = { id: string; started: number; closed: number | null; now: number; secs: number; wait: number; tasks: string[] };

/** The choices in the tab's menu. The first is the default. */
export const KEEP_TIMES: [secs: number, label: string][] = [[3600, '1 hour'], [900, '15 minutes'], [0, 'Immediately']];
/** The first agent that can keep shells. */
const SINCE = '0.2.0';

export const newKeep = (o: Partial<Keep> = {}): Keep => ({
  id: Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join(''), secs: KEEP_TIMES[0][0], wait: true, ...o });

export const keepTime = (secs: number) => KEEP_TIMES.find(([s]) => s === secs)?.[1] ?? `${Math.round(secs / 60)} minutes`;

/** Typed at the prompt of a new shell. If the agent can't do it, the plain shell stays and says why. */
export const keepLine = (k: Keep) => ` ${AGENT_PATH} shell ${k.id} ${k.secs} ${k.wait ? 1 : 0} && exit\r`;
/** In `keepLine`; still on screen while the agent hasn't taken over the window. */
export const KEEP_MARK = 'easyvisor-agent shell ';

/** A request to the agent in the middle of a kept shell's typing. */
export const keepRequest = (r: { secs: number; wait: boolean } | { end: true }) => '\x1eEV:' + agentLine({ shell: r });

/** What closing the window does, for the question before it. `k` is undefined for a plain shell. */
export function closeText(k: Keep | undefined, node: string): string {
  if (!k || (!k.secs && !k.wait)) return 'The shell ends and anything running in it stops.';
  if (!k.secs) return 'The shell ends as soon as nothing started in it is still running.';
  return `The shell stays on ${node} for ${keepTime(k.secs)}${k.wait ? ', and longer while something started in it is still running' : '. Then it ends, and anything still running in it stops'}. Until then you can open it again from the node's Shells page.`;
}

/** Where a kept shell stands, for the list. */
export function keptState(s: KeptShell): string {
  if (s.closed === null) return 'open in a window';
  const left = s.closed + s.secs - s.now;
  if (left > 0) return `closed, ends in ${Math.max(1, Math.ceil(left / 60))} min${s.wait && s.tasks.length ? ' or when its task is done, whichever is later' : ''}`;
  return s.wait && s.tasks.length ? 'closed, ends when its task is done' : 'ending';
}

// ---- Which nodes have an agent that keeps shells, remembered in this browser.
const KEY = 'ev_agents';
const read = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { return {}; } };
export function rememberAgent(node: string, version: string | null) {
  const all = read();
  if (version) all[node] = version; else delete all[node];
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* private window */ }
}
/** The version it had when last seen, or undefined. */
export const agentSeen = (node: string): string | undefined => read()[node];
export const nodeKeeps = (node: string) => { const v = read()[node]; return !!v && !older(v, SINCE); };
