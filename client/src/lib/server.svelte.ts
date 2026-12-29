// What Easyvisor's own web server does on the node besides Proxmox's calls:
// the agent's actions, without an agent to install or start. Pages don't ask
// for it themselves. lib/agent.svelte.ts uses the server for a node when it
// can, and the agent otherwise.
import { ApiError, writeOwn } from './api';
import { older } from './agentproto';
import { rememberAgent } from './keep';

/** `agent`: the version of the agent's code that the server brings along. */
export type Served = { node: string; agent: string; actions: string[] };

/** The server this page came from, once it has said that it has such actions. */
export const server = $state<{ here: Served | null }>({ here: null });

const ASK_AGAIN = 60000;
let asked = 0;
let asking: Promise<void> | null = null;

async function hello() {
  try {
    const r = await fetch('/easyvisor/v1/hello', { credentials: 'omit', signal: AbortSignal.timeout(8000) });
    const h = r.ok ? await r.json() : null;
    asked = Date.now();
    server.here = h?.node && h.agent && Array.isArray(h.actions) ? { node: h.node, agent: h.agent, actions: h.actions } : null;
    if (server.here) rememberAgent(server.here.node, server.here.agent); // its shells can stay too
  } catch { /* it may be restarting: keep what is known, and ask again next time */ }
}

/** Find out what the server can do, unless that was asked a moment ago. In the extension the page comes from Proxmox, so there is nothing to ask. Undefined when there is nothing to wait for. */
export function askServer(): Promise<void> | undefined {
  if (import.meta.env.MODE !== 'web' || (asked && Date.now() - asked < ASK_AGAIN)) return;
  return (asking ??= hello().finally(() => { asking = null; }));
}

/** Whether the server does these things on this node. `least`: the oldest version of the agent's code that will do. */
export const serves = (node: string, least = '0'): boolean => server.here?.node === node && !older(server.here.agent, least);

/** Have the server do an action on its own node. */
export async function serverDo<T = any>(node: string, action: string, params: Record<string, unknown>, timeoutS: number): Promise<T> {
  try {
    return await writeOwn<T>('/easyvisor/v1/do', { do: action, node, params }, AbortSignal.timeout(timeoutS * 1000));
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if ((e as Error).name === 'TimeoutError') throw new Error(`${node} is still working on it after ${timeoutS} seconds. Check again in a moment.`);
    throw new Error(`Easyvisor's web server on ${node} didn't answer. A change it had started still finishes.`);
  }
}
