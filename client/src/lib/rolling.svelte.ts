// Following and steering a rolling upgrade. The run
// itself goes on without this page: a small service on each node does the work.
// This only talks to the agent on any one node, because all of them can read
// how far the run is.
import { changed, currentTicket, opt } from './api';
import { AgentError, actionsOn, agentDo, canStartAgent, lookAgent, startAgent, type InstallAsk } from './agent.svelte';
import { AGENT_PATH, AGENT_VERSION } from './agentproto';
import { ask } from './confirm.svelte';
import { guests } from './cluster.svelte';
import { isCritical } from './migrate.svelte';
import { blockers, isActive, startDialog, type RollCheck, type RollStatus } from './rollrules';

export const roll = $state<{ status: RollStatus | null; /** This page is asking about a run. */ on: boolean; /** No node answers right now. */ lost: boolean; /** When it was last read. */ at: number }>({ status: null, on: false, lost: false, at: 0 });

// A run started here, remembered so that coming back to the page finds it.
const KEY = 'ev_rolling';
const remember = (id: string | null) => { try { if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY); } catch { /* private window */ } };
const remembered = () => { try { return !!localStorage.getItem(KEY); } catch { return false; } };

/** Whether there is, or was in the last day, a run to look at. Costs one ordinary request. */
export async function seenRun(): Promise<boolean> {
  if (remembered()) return true;
  const t = await opt<any[]>('/cluster/tasks');
  return (t ?? []).some((x) => x.type === 'evupgrade' && Date.now() / 1000 - x.starttime < 86400);
}

let nodesNow: () => string[] = () => [];
let timer: ReturnType<typeof setTimeout> | undefined;
let turn = 0;

/**
 * The first agent that knew about rolling upgrades. Any since can say how far a run is, and pass on what the person asks,
 * so a run that an older Easyvisor started stays in sight. 0.4.0 couldn't, so its list of actions decides.
 */
const SINCE = '0.3.0';
const knows = (n: string) => actionsOn(n).includes('roll_status');

/** Nodes to ask, best first: ones already connected, then ones that aren't about to restart. */
function askable(): string[] {
  const busy = roll.status?.nodes?.find((n) => n.state === 'running')?.node;
  const score = (n: string) => (knows(n) ? 0 : 2) + (n === busy ? 1 : 0);
  return [...nodesNow()].sort((a, b) => score(a) - score(b));
}
const where = (s: RollStatus | null) => (s?.nodes ?? []).map((n) => `${n.state}/${n.step}/${s!.online?.[n.node]}`).join();
const never: InstallAsk = async () => false;

async function read(): Promise<RollStatus | null> {
  let last: Error | null = null;
  for (const n of askable()) {
    try {
      if (!(await lookAgent(n, true, SINCE)) || !knows(n)) continue; // no agent there, or an old one
      return await agentDo<RollStatus>(n, 'roll_status', {}, 15);
    } catch (e) { last = e as Error; }
  }
  if (last) throw last;
  return null;
}

/** Keep `roll` up to date until the returned function is called. `online`: the nodes that can be asked. */
export function follow(online: () => string[]): () => void {
  if (!canStartAgent()) return () => {};
  nodesNow = online;
  const mine = ++turn;
  roll.on = true;
  const tick = async () => {
    try {
      const s = await read();
      if (mine !== turn) return;
      roll.lost = false;
      roll.at = Date.now();
      const moved = where(s) !== where(roll.status);
      roll.status = s;
      if (moved) changed(); // the nodes and guests on the page look different now
      if (isActive(s)) remember(s.plan.id); else if (s) remember(null);
    } catch {
      if (mine !== turn) return;
      roll.lost = true;
    }
    if (currentTicket() && (roll.lost || isActive(roll.status))) timer = setTimeout(tick, document.hidden ? 15000 : 3000);
    else roll.on = false;
  };
  clearTimeout(timer);
  tick();
  return () => { if (mine !== turn) return; turn++; clearTimeout(timer); roll.on = false; };
}

/** Pause, go on, try again, skip or end. */
export async function steer(what: 'pause' | 'go' | 'again' | 'skip' | 'end', node?: string) {
  const run = roll.status?.plan?.id;
  try {
    for (const n of askable()) {
      if (!(await startAgent(n, never, SINCE)) || !knows(n)) continue;
      await agentDo(n, 'roll_ask', { run, what, ...(node ? { node } : {}) }, 20);
      roll.status = await agentDo<RollStatus>(n, 'roll_status', {}, 15);
      return;
    }
    throw new AgentError('No node with the agent answers right now.');
  } catch (e) {
    await ask({ level: 'block', title: "That didn't reach the rolling upgrade", body: (e as Error).message });
  }
}

/** Ask once for all nodes that lack the agent, or have an older one. */
function askOnce(nodes: string[]): InstallAsk {
  let answer: Promise<boolean> | null = null;
  return () => (answer ??= ask({ level: 'quick', title: 'Put the Easyvisor agent on the nodes?', ok: 'Install and go on',
    body: `A rolling upgrade needs it on every node that takes part (${nodes.join(', ')}), and at least one of them has none or an older version. It is one small script.`,
    facts: [{ t: `Goes to ${AGENT_PATH}, version ${AGENT_VERSION}. Everyone on the node can run it, only root can change it` }, { t: 'While the upgrade goes on, it also runs as a service on these nodes. The service is removed when the upgrade is over' }] }));
}

/** Start the agent on every node, and ask each what the upgrade would do there. */
export async function checkNodes(nodes: string[], say: (t: string) => void): Promise<RollCheck[]> {
  const may = askOnce(nodes), out: RollCheck[] = [];
  for (const n of nodes) {
    say(`Starting the agent on ${n}…`);
    if (!(await startAgent(n, may))) throw new AgentError('Nothing was started: every node of the upgrade needs the agent.');
  }
  const s = await agentDo<RollStatus>(nodes[0], 'roll_status', {}, 20);
  if (isActive(s)) { roll.status = s; throw new AgentError('A rolling upgrade is running already. Close this to see it.'); }
  for (const n of nodes) {
    say(`Checking ${n}…`);
    out.push(await agentDo<RollCheck>(n, 'roll_check', {}, 180).catch((e) => { throw new AgentError(`${n}: ${(e as Error).message}`); }));
  }
  return out;
}

export async function startRun(nodes: string[], o: { pause: number | null; restart: boolean; strict: boolean; others: string }, say: (t: string) => void) {
  for (const n of nodes) {
    say(`Preparing ${n}…`);
    await agentDo(n, 'roll_join', {}, 60).catch((e) => { throw new AgentError(`${n}: ${(e as Error).message}`); });
  }
  say('Starting…');
  const { id } = await agentDo<{ id: string }>(nodes[0], 'roll_start', { nodes, pause: o.pause, restart: o.restart, strict: o.strict, others: o.others }, 60);
  remember(id);
  roll.status = await agentDo<RollStatus>(nodes[0], 'roll_status', {}, 20).catch(() => null);
}

/** Check the nodes, ask, and start. Throws when there is nothing to do, something is in the way, or the person says no. */
export async function checkAndStart(ns: string[], o: { pause: number | null; restart: boolean; strict: boolean; others: 'move' | 'stay' }, say: (t: string) => void) {
  const cs = await checkNodes(ns, say), bad = blockers(cs);
  if (bad) throw new Error(bad);
  if (cs.every((c) => !c.packages && !(o.restart && c.restart))) throw new Error('None of these nodes has anything to install. “Check all nodes” looks for new updates.');
  const down = new Set(cs.flatMap((c) => [...c.stay, ...(o.others === 'stay' ? c.move : []), ...c.byha.filter((g) => g.type === 'lxc'), ...c.move.filter((g) => g.type === 'lxc')].map((g) => g.vmid)));
  const critical = guests().filter((g) => down.has(g.vmid!) && isCritical(g)).map((g) => g.name ?? String(g.vmid));
  if (!(await ask(startDialog(cs, o, critical)))) throw new Error('Nothing was started.');
  await startRun(ns, o, say);
}
