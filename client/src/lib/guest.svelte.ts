// What the guest pages share: the guest's config and status, loaded once per
// page and refreshed after changes, plus running an action from a button
// with the right confirmation.
import { kept, opt, write, waitTask, taskOk, onWrite, poll, settled } from './api';
export { backupsOf } from './guestbackups';
import { guest as findGuest, refresh, type Res } from './cluster.svelte';
import { ask, guestFacts, guestDialog, cancelsShutdown, type GuestOp } from './confirm.svelte';
import { powerCall, powerState } from './power';
import { go, route } from '../app/router.svelte';

export type Kind = 'vm' | 'ct';
export const apiType = (k: Kind) => (k === 'vm' ? 'qemu' : 'lxc') as 'qemu' | 'lxc';
export const kindName = (k: Kind) => (k === 'vm' ? 'VM' : 'container') as 'VM' | 'container';

/** The guest from the cluster list (node, name, status, usage). */
export const guestOf = (k: Kind, vmid: string | number): Res | undefined => findGuest(apiType(k), vmid);

/** Base API path for a guest. */
export const base = (k: Kind, g: Res) => `/nodes/${g.node}/${apiType(k)}/${g.vmid}`;

/** Parse "a=1,b=2,disk" into { a: '1', b: '2', _: 'disk' }. */
export function kv(v: unknown): Record<string, string> {
  const o: Record<string, string> = {};
  for (const x of String(v ?? '').split(',')) {
    const i = x.indexOf('=');
    if (i < 0) o._ = x;
    else o[x.slice(0, i)] = x.slice(i + 1);
  }
  return o;
}

export const tagsOf = (cfg: any) => String(cfg?.tags ?? '').split(/[;,\s]+/).filter(Boolean);

/** Load something for a page now, again every 15 s (or `ms`) and after every change. */
export function live(load: () => Promise<void>, ms = 15000) {
  load();
  let on = true;
  const stop = poll(load, ms);
  const off = onWrite(settled(() => { if (on) load(); }, 600));
  return () => { on = false; stop(); off(); };
}

/** Guests being force stopped: a shutdown that this cuts short isn't a failure to report. */
const stopping = new Set<string>();

/** Run a guest action: confirm as the rules say, call the API, wait for the task. */
export async function guestAction(op: GuestOp, k: Kind, g: Res): Promise<void> {
  if (op !== 'stop') return runAction(op, k, g);
  stopping.add(g.id);
  try { await runAction(op, k, g); } finally { stopping.delete(g.id); }
}

async function runAction(op: GuestOp, k: Kind, g: Res): Promise<void> {
  const state = powerState(g);
  const f = await guestFacts(apiType(k), g.node!, g.vmid!, op === 'destroy');
  if (!(await ask(guestDialog(op, kindName(k), g.name ?? String(g.vmid), f)))) return;
  const B = base(k, g);
  try {
    if (op === 'unlock') {
      await write('PUT', B + '/config', { delete: 'lock' });
      return;
    }
    const c = powerCall(op, state, cancelsShutdown(f));
    const upid = op === 'destroy' ? await write<string>('DELETE', `${B}?purge=1`) : await write<string>('POST', `${B}/status/${c.path}`, c.params);
    const st = await waitTask(g.node!, upid, c.timeout ?? 600); // a clean shutdown takes as long as the guest needs
    if (st === 'timeout') await ask({ level: 'block', title: 'Still running', body: `It is taking longer than usual and goes on by itself. See Tasks for how it goes.`, facts: op === 'shutdown' ? [{ t: `If the ${kindName(k)} doesn't react, use Force stop` }] : undefined });
    else if (!taskOk(st)) {
      const cur = op === 'shutdown' ? await opt<any>(B + '/status/current') : null;
      if (op === 'shutdown' && (stopping.has(g.id) || cur?.status === 'stopped')) { /* force stopped meanwhile */ }
      else await ask({ level: 'block', title: `${op === 'destroy' ? 'Destroy' : 'That'} didn't finish`, body: st, facts: op === 'shutdown' ? [{ t: `If the ${kindName(k)} doesn't react, use Force stop` }] : undefined });
    }
    else if (op === 'destroy' && route.path.startsWith(`${k}/${g.vmid}`)) go(`node/${g.node}`); // unless they went elsewhere meanwhile
  } catch (e) {
    await ask({ level: 'block', title: 'That failed', body: (e as Error).message });
  }
  await refresh();
  // The cluster list gets a guest's new state from the node every 10 seconds.
  setTimeout(refresh, 11000);
}
