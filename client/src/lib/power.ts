// Power rules shared by the guest header and the node page: what state a guest
// is really in, which actions fit it, and the question to ask before a node
// restarts or shuts down. Pure, so it can be tested.
import type { Res } from './cluster.svelte';
import type { DialogSpec, Fact, GuestOp } from './confirm.svelte';

export type PowerState = 'on' | 'paused' | 'hibernated' | 'off';

/** The cluster list gives QEMU's own state for VMs, so "not running" isn't the same as "off". */
export function powerState(g: Pick<Res, 'status' | 'lock'> | undefined): PowerState {
  const s = g?.status;
  if (s === 'paused' || s === 'suspended') return 'paused';
  // prelaunch: created but not started, as during a backup of a stopped VM
  if (!s || s === 'stopped' || s === 'unknown' || s === 'prelaunch') return g?.lock === 'suspended' ? 'hibernated' : 'off';
  return 'on';
}

export const POWER_TEXT: Record<PowerState, string> = { on: 'Running', paused: 'Paused', hibernated: 'Hibernated', off: 'Stopped' };

/** Actions for a guest: the everyday ones as buttons, the rest in the More menu. Containers only stop. */
export function powerOps(kind: 'vm' | 'ct', state: PowerState): { main: GuestOp[]; more: GuestOp[] } {
  if (state === 'off') return { main: ['start'], more: [] };
  if (state === 'hibernated') return { main: ['resume'], more: [] };
  // Proxmox refuses to shut down or restart a paused VM.
  if (state === 'paused') return { main: ['resume'], more: ['reset', 'stop'] };
  return { main: ['reboot', 'shutdown'], more: kind === 'vm' ? ['pause', 'hibernate', 'reset', 'stop'] : ['stop'] };
}

/** While an action runs the others wait, except that a shutdown that hangs can be cut short. */
export const canRun = (op: GuestOp, busy: GuestOp[]) => !busy.length || (op === 'stop' && busy.every((b) => b === 'shutdown'));

/** The API call for a guest action: path under /status, parameters, and how long it may take (seconds). */
export function powerCall(op: GuestOp, state: PowerState, cancelShutdown = false): { path: string; params?: Record<string, number>; timeout?: number } {
  if (op === 'pause') return { path: 'suspend' };
  // Memory goes to or comes from disk, which can take minutes on a big VM.
  if (op === 'hibernate') return { path: 'suspend', params: { todisk: 1 }, timeout: 3600 };
  // Starting a hibernated VM restores it, and unlike "resume" it goes through HA.
  if (op === 'resume') return state === 'hibernated' ? { path: 'start', timeout: 3600 } : { path: 'resume' };
  if (op === 'stop' && cancelShutdown) return { path: 'stop', params: { 'overrule-shutdown': 1 } };
  return { path: op };
}

export type NodePowerOp = 'reboot' | 'shutdown';
export type NodeFacts = {
  /** Names of guests that are on, split by whether HA looks after them. */
  guests: string[]; haGuests: string[];
  /** datacenter.cfg ha: shutdown_policy */
  policy: string;
  osds: number[];
  nodesOnline: number; nodesTotal: number;
  /** This page is served by the node itself. */
  local: boolean;
  /** Proxmox doesn't say which guests run. */
  guestsUnknown?: boolean;
  /** Ceph's disks couldn't be read. */
  osdsUnknown?: boolean;
};

const some = (names: string[], what: string) => `${names.length} ${what}${names.length > 1 ? 's' : ''}`;

export function nodeDialog(op: NodePowerOp, node: string, f: NodeFacts): DialogSpec {
  const off = op === 'shutdown';
  const facts: Fact[] = [];
  if (f.guests.length) facts.push({ k: 'w', t: `${some(f.guests, 'running guest')} will stop: ${f.guests.join(', ')}` });
  if (f.haGuests.length) {
    const who = `${some(f.haGuests, 'HA guest')} (${f.haGuests.join(', ')})`;
    if (f.policy === 'migrate') facts.push({ t: `HA moves ${who} to other nodes first` });
    else if (f.policy === 'freeze' || (f.policy !== 'failover' && !off)) facts.push({ k: 'w', t: `${who} will stop and stay off until ${node} is back` });
    else facts.push({ k: 'w', t: `${who} will stop, then HA starts ${f.haGuests.length > 1 ? 'them' : 'it'} on other nodes${off ? '' : ` if ${node} isn't back soon`}` });
  }
  if (f.guestsUnknown) facts.push({ k: 'w', t: "Proxmox doesn't know now which guests run on it. Any that do will stop" });
  else if (!f.guests.length && !f.haGuests.length) facts.push({ t: 'No running guests on it' });
  if (f.osds.length) facts.push({ k: 'w', t: `Ceph: ${f.osds.map((o) => 'osd.' + o).join(', ')} will be down ${off ? 'until it is back' : 'while it restarts'}` });
  else if (f.osdsUnknown) facts.push({ k: 'w', t: "Couldn't read whether Ceph uses disks on it" });
  const left = f.nodesOnline - 1;
  if (f.nodesTotal > 1 && left <= f.nodesTotal / 2) {
    facts.push({ k: 'w', t: `Only ${left} of ${f.nodesTotal} nodes stay online, which isn't a majority: without a QDevice the cluster loses quorum while ${node} is down` });
  }
  if (f.local) facts.push({ k: 'w', t: `You're connected through ${node}, so this page stops working ${off ? 'until it is back' : 'while it restarts'}` });
  return {
    level: 'typed', danger: true, name: node, facts,
    title: `${off ? 'Shut down' : 'Restart'} ${node}?`, ok: off ? 'Shut down node' : 'Restart node',
    body: off ? 'Powers the whole node off. To turn it back on you need its power button, remote management or Wake-on-LAN.'
      : 'Restarts the whole node.',
  };
}
