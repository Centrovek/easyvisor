// Rolling upgrades: what the agent reports, as steps
// to show, and what to say before a run starts. Pure, so it can be tested; the
// talking is in lib/rolling.svelte.ts and the work in agent/easyvisor-agent.
import type { Btn, Cell, Step } from '../app/tiles/types';
import type { Res } from './cluster.svelte';
import type { DialogSpec, Fact } from './confirm.svelte';

export type StepKey = 'check' | 'away' | 'upgrade' | 'restart' | 'health' | 'back';
export type NodeRun = {
  node: string; state: 'waiting' | 'running' | 'stopped' | 'done' | 'skipped' | 'ended';
  step?: StepKey; steps?: Partial<Record<StepKey, { from?: number; to?: number; note?: string; warn?: string[] }>>;
  /** Why it stopped. */ why?: string; /** The run changed nothing: there was nothing to install. */ nothing?: number;
  started?: number; ended?: number; packages?: number; upid?: string; /** It was told to restart. */ boot?: string;
};
export type RollPlan = { id: string; nodes: string[]; started: number; /** Minutes between nodes; null waits for a person. */ pause: number | null; strict: number; restart: number; others: 'move' | 'stay' };
export type RollStatus = {
  /** The node's clock. */ now: number; plan: RollPlan | null; ask?: { pause?: number; end?: number }; online?: Record<string, number>; quorate?: number; nodes?: NodeRun[];
  /** What the next node waits for: a node, or one of these. */ waits?: '' | 'pause' | 'time' | 'person' | string;
};
export type RollGuest = { vmid: number; type: string; name?: string; why?: string };
/** What the agent on a node says before a run. */
export type RollCheck = { node: string; packages: number; kernel: boolean; restart: string; ceph: boolean; ha: boolean; stop: string[]; warn: string[]; /** What Ceph warns about already. The same on every node. */ cephsays?: string[]; byha: RollGuest[]; move: RollGuest[]; stay: RollGuest[] };

export const STEPS: [StepKey, string][] = [['check', 'Check the cluster'], ['away', 'Move guests away'], ['upgrade', 'Install updates'], ['restart', 'Restart'], ['health', 'Health check'], ['back', 'Bring guests back']];
const OVER = new Set(['done', 'skipped', 'ended']);

export const isOver = (s: RollStatus | null) => !!s?.plan && (s.nodes ?? []).every((n) => OVER.has(n.state));
export const isActive = (s: RollStatus | null): s is RollStatus & { plan: RollPlan; nodes: NodeRun[] } => !!s?.plan && !isOver(s);
/** The node that works, or stopped. */
export const atWork = (s: RollStatus) => (s.nodes ?? []).find((n) => n.state === 'running' || n.state === 'stopped');
export const nextUp = (s: RollStatus) => (s.nodes ?? []).find((n) => n.state === 'waiting');

/** Seconds as "40 s", "12 min" or "1 h 5 min". */
export function took(s: number): string {
  if (s < 60) return `${Math.max(0, Math.round(s))} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** When the next node starts by itself, in the node's clock, or null. */
export function startsAt(s: RollStatus): number | null {
  if (s.waits !== 'time' || s.plan?.pause == null) return null;
  const last = (s.nodes ?? []).filter((n) => n.state === 'done' && !n.nothing).at(-1);
  return last?.ended ? last.ended + s.plan.pause * 60 : null;
}

export type RollButtons = { again: (node: string) => void; skip: (node: string) => void; log: (n: NodeRun) => void; no: string };

/** What a node that was told to restart still waits for: guests that ran before, and haven't shut down yet. */
export function goingDown(s: RollStatus, n: NodeRun, guests: Res[]): string {
  const from = n.steps?.restart?.from;
  if (n.state !== 'running' || n.step !== 'restart' || !n.boot || !from || (s.online && !s.online[n.node])) return '';
  // Guests that started since belong to the time after the restart.
  const on = guests.filter((g) => g.node === n.node && g.status === 'running' && (g.uptime ?? 0) > s.now - from);
  return on.length ? `Waiting for guests to shut down: ${on.map((g) => g.name || String(g.vmid)).join(', ')}. Proxmox turns off a guest that doesn't react, after 3 minutes unless the guest has its own time.` : '';
}

/** Every node as a step, with its own steps inside. `guests`: the cluster's guests, to say what a restart waits for. */
export function rollSteps(s: RollStatus, b: RollButtons, guests: Res[] = []): Step[] {
  const next = nextUp(s), busy = atWork(s);
  return (s.nodes ?? []).map((n): Step => {
    const gone = s.online && !s.online[n.node];
    const inside = n.nothing || n.state === 'waiting' ? [] : STEPS.map(([k, title]): Step => {
      const x = n.steps?.[k];
      const state: Step['state'] = x?.to ? 'done' : k !== n.step ? (n.state === 'running' || n.state === 'stopped' ? 'wait' : 'skip') : n.state === 'running' ? 'now' : n.state === 'stopped' ? 'bad' : 'skip';
      return { key: k, title, state, text: state === 'bad' ? undefined : x?.note, lines: (x?.warn ?? []).map((t): Cell => ({ text: t, tone: 'warn' })), time: x?.from && (x.to || state === 'now') ? took((x.to ?? s.now) - x.from) : undefined };
    });
    const warned = STEPS.some(([k]) => n.steps?.[k]?.warn?.length);
    const text = n.state === 'stopped' ? n.why
      : n.state === 'running' ? (gone ? (n.step === 'restart' ? 'Restarting. It is offline for the moment.' : 'Offline. The run goes on when it is back.') : goingDown(s, n, guests) || undefined)
      : n.state === 'done' ? (n.nothing ? 'Nothing to install' : warned ? 'Done, with something to look at' : undefined)
      : n.state === 'skipped' ? 'Skipped' : n.state === 'ended' ? (n.why ?? 'Not upgraded: the run was ended') : gone ? 'Offline' : n === next && !busy ? waitText(s) : undefined;
    const buttons: Btn[] = [];
    if (n.state === 'stopped') buttons.push({ label: 'Try again', run: () => b.again(n.node), no: b.no, look: 'main' }, { label: 'Skip this node', run: () => b.skip(n.node), no: b.no });
    if (n.upid) buttons.push({ label: 'Upgrade log', run: () => b.log(n) });
    return { key: n.node, title: { obj: { node: n.node } }, state: n.state === 'done' ? 'done' : n.state === 'running' ? 'now' : n.state === 'stopped' ? 'bad' : n.state === 'waiting' ? 'wait' : 'skip',
      text, steps: inside.length ? inside : undefined, buttons, time: n.started && !n.nothing ? took((n.ended ?? s.now) - n.started) : undefined };
  });
}

/** What the next node waits for, in words. */
export function waitText(s: RollStatus): string {
  if (s.waits === 'pause') return 'Paused until you press Go on';
  if (s.waits === 'person') return 'Waits until you press Go on';
  const t = startsAt(s);
  if (t != null) return `Starts in ${took(t - s.now)}`;
  return 'Starts in a moment';
}

/** The order: as given, with the node this page comes from last, so the page stays as long as it can. */
export const inOrder = (nodes: string[], here?: string) => [...nodes.filter((n) => n !== here), ...nodes.filter((n) => n === here)];

/** The pause field: minutes, or empty for "wait for me". */
export const pauseOf = (x: string): number | null => (x.trim() === '' ? null : Number(x));
export const pauseBad = (x: string) => (x.trim() === '' || /^\d{1,4}$/.test(x.trim()) ? undefined : 'A whole number of minutes, or nothing.');

const names = (gs: RollGuest[]) => gs.map((g) => g.name || String(g.vmid)).join(', ');

/** What stands in the way on some node, or ''. */
export const blockers = (cs: RollCheck[]) => cs.filter((c) => c.packages || c.restart).flatMap((c) => c.stop.map((t) => `${c.node}: ${t}`)).join(' ');

/** The question before it starts. `critical`: names of guests tagged critical that will be interrupted. */
export function startDialog(cs: RollCheck[], o: { restart: boolean; others: 'move' | 'stay'; pause: number | null }, critical: string[]): DialogSpec {
  const facts: Fact[] = [...new Set(cs.flatMap((c) => c.cephsays ?? []))].map((t) => ({ k: 'w', t: `Ceph warns already: ${t}` }));
  for (const c of cs) {
    if (!c.packages && !(o.restart && c.restart)) { facts.push({ t: `${c.node}: nothing to install, so it is left alone` }); continue; }
    const again = o.restart && (c.kernel || !!c.restart);
    const stay = o.others === 'move' ? c.stay : [...c.move, ...c.stay];
    const cts = [...c.byha, ...(o.others === 'move' ? c.move : [])].filter((g) => g.type === 'lxc');
    facts.push({ t: `${c.node}: ${c.packages === 1 ? '1 update' : `${c.packages} updates`}${again ? ', then a restart' : ''}` });
    if (cts.length) facts.push({ k: 'w', t: `${c.node}: these containers restart when they move away, and again when they move back: ${names(cts)}` });
    if (stay.length && again) facts.push({ k: 'w', t: `${c.node}: these guests shut down while it restarts: ${names(stay)}` });
    for (const w of c.warn) facts.push({ k: 'w', t: `${c.node}: ${w}` });
  }
  const first = cs.find((c) => c.packages || (o.restart && c.restart))?.node ?? '';
  return {
    level: critical.length ? 'typed' : 'quick', name: first, title: 'Start the rolling upgrade?', ok: 'Start', facts: [...facts, ...(critical.length ? [{ k: 'b' as const, t: `Tagged critical: ${critical.join(', ')}` }] : [])],
    body: `One node at a time, starting with ${first}. It goes on when you close this page, and stops by itself when something goes wrong.`,
  };
}
