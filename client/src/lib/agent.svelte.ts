// Starting the Easyvisor agent on a node and asking it to do things
//. The agent runs in a node shell that Easyvisor
// opens for it, so Proxmox decides who gets one, nothing listens on the
// network, and the agent ends when this page's connection does.
//
// When this page comes from Easyvisor's own web server, that server does the same
// on its node, so no agent is started there. Pages needn't know which of the two it is.
import { currentTicket, ticketUser, write } from './api';
import { AGENT_SOURCE, AGENT_VERSION, INSTALL_ERRORS, Reader, agentLine, agentNeed, bootLine, installScript, older, runScript, scriptLine, typed, type Hello, type Reply } from './agentproto';
import { agentSeen, rememberAgent } from './keep';
import { askServer, server, serverDo, serves } from './server.svelte';

export class AgentError extends Error {}

type Conn = { ws: WebSocket; hello: Hello; next: number; waiting: Map<number, { resolve: (r: any) => void; reject: (e: Error) => void }> };
const conns = new Map<string, Conn>();

/** The agents running for this page, by node. */
export const agents = $state<Record<string, Hello>>({});
/** What can be asked on a node right now, without starting anything. */
export const actionsOn = (node: string): string[] => (serves(node) ? server.here!.actions : agents[node]?.actions ?? []);

/** Proxmox signs only root@pam in to a node's shell by itself; anyone else is asked for a Linux login there. */
export const signedInAs = () => ticketUser(currentTicket() ?? '');
export const canStartAgent = () => signedInAs() === 'root@pam';

/** Asked when the node has no agent, or an older one. Resolves with whether to go ahead. */
export type InstallAsk = (need: 'install' | 'update', found: string) => Promise<boolean>;

const sha256 = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Open a node shell, start the agent in it, and wait for its hello. Null when the person said no to installing it. */
async function start(node: string, mayInstall: InstallAsk, least: string): Promise<Conn | null> {
  let term: { port: number | string; ticket: string; user: string };
  try { term = await write('POST', `/nodes/${node}/termproxy`); } catch (e) { throw new AgentError(`Proxmox didn't open a shell on ${node}: ${(e as Error).message}`); }
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api2/json/nodes/${node}/vncwebsocket?port=${encodeURIComponent(String(term.port))}&vncticket=${encodeURIComponent(term.ticket)}`, 'binary');
  ws.binaryType = 'arraybuffer';

  return new Promise<Conn | null>((resolve, reject) => {
    const reader = new Reader();
    const conn: Conn = { ws, hello: null as unknown as Hello, next: 1, waiting: new Map() };
    let state: 'login' | 'shell' | 'boot' | 'asking' | 'starting' | 'ready' = 'login';
    let settled = false;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    let limit: ReturnType<typeof setTimeout> | undefined;
    const type = (text: string) => typed(text).forEach((m) => ws.send(m));
    const ping = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send('2'); }, 30000);
    const fail = (why: string) => { if (!settled) { settled = true; clearTimeout(limit); reject(new AgentError(why)); } ws.close(); };
    const within = (s: number, why: string) => { clearTimeout(limit); limit = setTimeout(() => fail(why), s * 1000); };
    within(20, `The shell on ${node} didn't answer.`);

    const boot = () => {
      if (state !== 'shell') return;
      if (reader.asksLogin) return fail(`The shell on ${node} asks for a login, so Easyvisor can't start the agent in it.`);
      state = 'boot';
      type(bootLine);
      within(20, `The shell on ${node} opened, but the agent's check didn't run in it.`);
    };

    const found = async (version: string) => {
      const need = agentNeed(version, least);
      rememberAgent(node, /^\d+(\.\d+)+$/.test(version) ? version : null);
      if (need !== 'run') {
        state = 'asking';
        clearTimeout(limit);
        if (!(await mayInstall(need, version))) { settled = true; ws.close(); return resolve(null); }
        if (ws.readyState !== WebSocket.OPEN) return fail(`The connection to ${node} closed while waiting.`);
      }
      state = 'starting';
      within(30, `The agent didn't start on ${node}.`);
      type(scriptLine(need === 'run' ? runScript : installScript(AGENT_SOURCE, await sha256(AGENT_SOURCE))));
    };

    const message = (m: Reply) => {
      if (m.hello) {
        clearTimeout(limit);
        state = 'ready';
        settled = true;
        conn.hello = m.hello;
        conns.set(node, conn);
        agents[node] = m.hello;
        rememberAgent(node, m.hello.version);
        return resolve(conn);
      }
      const w = m.id == null ? undefined : conn.waiting.get(m.id);
      if (!w) return;
      conn.waiting.delete(m.id!);
      if (m.ok) w.resolve(m.result); else w.reject(new AgentError(m.error ?? 'The agent gave no reason.'));
    };

    let first = '';
    const text = new TextDecoder('latin1');
    ws.onopen = () => ws.send(`${term.user}:${term.ticket}\n`);
    ws.onmessage = (e) => {
      let s = typeof e.data === 'string' ? e.data : text.decode(e.data);
      if (state === 'login') { // Proxmox answers "OK" before anything else
        first += s;
        if (first.length < 2) return;
        if (!first.startsWith('OK')) return fail(`Proxmox refused the shell connection to ${node}.`);
        s = first.slice(2);
        state = 'shell';
        ws.send('1:200:50:');
      }
      for (const n of reader.push(s)) {
        if ('boot' in n) { if (state === 'boot') found(n.boot).catch((err) => fail((err as Error).message)); }
        else if ('install' in n) fail(INSTALL_ERRORS[n.install] ?? 'The agent could not be installed.');
        else message(n.msg);
      }
      if (state === 'shell') { // type once the prompt is there, or the shell has gone quiet
        clearTimeout(quiet);
        if (reader.text) quiet = setTimeout(boot, reader.atPrompt || reader.asksLogin ? 200 : 3000);
      }
    };
    ws.onclose = () => {
      clearInterval(ping);
      clearTimeout(quiet);
      clearTimeout(limit);
      if (conns.get(node) === conn) { conns.delete(node); delete agents[node]; }
      for (const w of conn.waiting.values()) w.reject(new AgentError(`The connection to ${node} closed before the agent answered. A change it had started still finishes.`));
      conn.waiting.clear();
      if (!settled) { settled = true; reject(new AgentError(`The shell on ${node} closed before the agent started.`)); }
    };
  });
}

const starting = new Map<string, Promise<Conn | null>>();

/**
 * Start the agent on a node, unless it already runs for this page or the web server does its work there.
 * False when the person said no to installing it.
 * `least`: the oldest version that will do. Without it, an agent older than this Easyvisor is replaced, after asking.
 */
export async function startAgent(node: string, mayInstall: InstallAsk, least = AGENT_VERSION): Promise<boolean> {
  const asked = askServer();
  if (asked) await asked; // only then, so that two starts at once keep their order
  if (serves(node, least)) return true;
  while (true) {
    const c = conns.get(node), going = starting.get(node);
    if (c && !older(c.hello.version, least)) return true;
    if (going) { // look again after: it may have been started for something that an older one can do
      if (!(await going)) return false;
      continue;
    }
    if (c) { conns.delete(node); delete agents[node]; c.ws.close(); }
    const p = start(node, mayInstall, least).finally(() => starting.delete(node));
    starting.set(node, p);
    return !!(await p);
  }
}

// ---- Looking for an agent without being asked to: pages that load by themselves, again and again

/** When looking failed, by node: how often, and from when it may be tried again. */
const failed = new Map<string, { times: number; until: number }>();
/** Nodes that were looked at without anything being known about them. Once per page is enough. */
const tried = new Set<string>();

/**
 * Use the agent on a node if it is there, without asking the person anything. For what runs by itself.
 * Every look opens a login shell on the node, so it only happens where this browser has seen an agent
 * that is new enough, and less and less often when it fails. `unknown`: also look once where nothing is known.
 * `least`: the oldest version that will do.
 */
export async function lookAgent(node: string, unknown = false, least = AGENT_VERSION): Promise<boolean> {
  const asked = askServer();
  if (asked) await asked; // only then, so that two starts at once keep their order
  if (serves(node, least)) return true;
  const c = conns.get(node);
  if (c) return !older(c.hello.version, least);
  if (starting.has(node)) return startAgent(node, async () => false, least);
  const seen = agentSeen(node), f = failed.get(node);
  if (seen ? agentNeed(seen, least) !== 'run' : !unknown || tried.has(node)) return false;
  if (f && Date.now() < f.until) throw new AgentError(`The agent on ${node} didn't start. It is tried again later.`);
  tried.add(node);
  try {
    const ok = await startAgent(node, async () => false, least);
    failed.delete(node);
    return ok;
  } catch (e) {
    const times = (f?.times ?? 0) + 1;
    failed.set(node, { times, until: Date.now() + Math.min(600, 30 * 2 ** (times - 1)) * 1000 });
    throw e;
  }
}

/** Have one of the agent's actions done on a node: by the web server there, or by the running agent. */
export function agentDo<T = any>(node: string, action: string, params: Record<string, unknown> = {}, timeoutS = 60): Promise<T> {
  const c = conns.get(node);
  // An agent that was started although the server is there is a newer one.
  if (serves(node, c?.hello.version)) return serverDo<T>(node, action, params, timeoutS).catch((e) => { throw new AgentError((e as Error).message); });
  if (!c) return Promise.reject(new AgentError(`The agent isn't running on ${node}.`));
  const id = c.next++;
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => { c.waiting.delete(id); reject(new AgentError(`The agent on ${node} is still working on it after ${timeoutS} seconds. Check again in a moment.`)); }, timeoutS * 1000);
    c.waiting.set(id, { resolve: (r) => { clearTimeout(t); resolve(r); }, reject: (e) => { clearTimeout(t); reject(e); } });
    typed(agentLine({ ...params, id, do: action })).forEach((m) => c.ws.send(m));
  });
}

/** End the agent on a node. A change it is making finishes first. */
export async function endAgent(node: string) {
  const c = conns.get(node);
  if (!c) return;
  await agentDo(node, 'end').catch(() => {});
  c.ws.close();
}
