// Node maintenance mode: what state a node is in, what happens to its guests,
// and the question to ask first. Pure, so it can be tested.
//
// Proxmox VE 9.3 added PUT /nodes/{node}/maintenance (Sys.Modify on /). Before
// that it is only a command on a node. Both only ask HA, whose manager acts a
// few seconds later, and HA only moves guests that it manages and keeps running.
import type { Res } from './cluster.svelte';
import type { DialogSpec, Fact } from './confirm.svelte';
import { isCritical, isCt, sid } from './migrate.svelte';

/** The parts of GET /cluster/ha/status/current used here. */
export type HaStatus = {
  type?: string; node?: string; status?: string;
  /** lrm entries, PVE 9.3+ */ 'maintenance-requested'?: number | boolean; 'maintenance-request-queued'?: number | boolean;
  /** fencing entry, PVE 9.2+ */ 'armed-state'?: string;
};

export type Maint = {
  /** HA keeps a status for this node. It doesn't until HA has been used on the cluster. */
  known: boolean;
  /** Proxmox can switch it through the API (9.3+). */
  api: boolean;
  /** Maintenance mode was asked for and not taken back. */
  requested: boolean;
  /** A request is waiting for HA to pick it up. */
  queued: boolean;
  /** HA treats the node as in maintenance now. Also true while it shuts down under the "migrate" policy. */
  active: boolean;
  /** HA is disarmed, or about to be, and then ignores requests to turn it on. */
  disarmed: boolean;
};

export function maintOf(st: HaStatus[], node: string, hastate?: string): Maint {
  const lrm = st.find((s) => s.type === 'lrm' && s.node === node);
  const api = lrm?.['maintenance-requested'] !== undefined;
  const active = hastate === 'maintenance' || /maintenance/.test((lrm?.status ?? '').replace(node, ''));
  const armed = st.find((s) => s.type === 'fencing')?.['armed-state'];
  return {
    known: !!lrm, api, active,
    // older versions don't report the request, only its effect
    requested: api ? !!+lrm!['maintenance-requested']! : active,
    queued: !!+(lrm?.['maintenance-request-queued'] ?? 0),
    disarmed: !!armed && /^disarm/.test(armed),
  };
}

/** In maintenance mode, going into it or not yet out of it. */
export const inMaint = (st: HaStatus[], node: string, hastate?: string) => { const m = maintOf(st, node, hastate); return m.active || m.requested; };

export type HaRes = { sid: string; state?: string };
export type Split = {
  /** HA moves these. */ moves: Res[];
  /** HA manages these but doesn't move them: they aren't meant to run. */ off: Res[];
  /** HA doesn't manage these. */ rest: Res[];
};

export function splitGuests(gs: Res[], ha: HaRes[]): Split {
  const state = new Map(ha.map((h) => [h.sid, h.state ?? 'started']));
  const out: Split = { moves: [], off: [], rest: [] };
  for (const g of gs) {
    const s = state.get(sid(g));
    // "enabled" is an old name for "started"
    if (!s || s === 'ignored') out.rest.push(g);
    else (s === 'started' || s === 'enabled' ? out.moves : out.off).push(g);
  }
  return out;
}

export const command = (node: string, on: boolean) => `ha-manager crm-command node-maintenance ${on ? 'enable' : 'disable'} ${node}`;

const count = (gs: Res[], what: string) => `${gs.length} ${what}${gs.length === 1 ? '' : 's'}`;
const names = (gs: Res[]) => gs.map((g) => g.name ?? String(g.vmid)).join(', ');

/** `targets`: how many other nodes are online and not in maintenance themselves. */
export function maintDialog(on: boolean, node: string, s: Split, targets: number, disarmed: boolean): DialogSpec {
  if (!on) {
    return {
      level: 'quick', title: `Take ${node} out of maintenance mode?`, ok: 'Leave maintenance mode',
      body: `HA can use ${node} again, and moves its guests back, including ones you moved by hand meanwhile.`,
      facts: [{ t: 'Containers restart when they move back' }, ...(disarmed ? [{ k: 'w' as const, t: 'HA is disarmed, so nothing moves back until it is armed again' }] : [])],
    };
  }
  const facts: Fact[] = [];
  const cts = s.moves.filter((g) => isCt(g) && g.status === 'running');
  const stay = s.rest.filter((g) => g.status !== 'stopped');
  if (s.moves.length) {
    facts.push(targets ? { t: `HA moves ${count(s.moves, 'guest')} to other nodes: ${names(s.moves)}` }
      : { k: 'w', t: `No other node can take ${count(s.moves, 'HA guest')}: ${names(s.moves)}` });
    if (targets && cts.length) facts.push({ k: 'w', t: `Containers restart when they move: ${names(cts)}` });
  } else facts.push({ t: 'HA has no guests to move' });
  if (stay.length) facts.push({ k: 'w', t: `${count(stay, 'running guest')} not managed by HA will stay on ${node}: ${names(stay)}` });
  const critical = targets > 0 && cts.some(isCritical);
  return {
    level: critical ? 'typed' : 'quick', name: node, title: `Put ${node} in maintenance mode?`, ok: 'Enter maintenance mode', facts,
    body: `HA moves its guests off ${node} and keeps them away until you turn this off again, even if the node restarts.`,
  };
}
