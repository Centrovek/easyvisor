// Start, shut down, restart or move the ticked guests of a list, on one node
// or several: one confirmation for the whole batch, four at a time
//.
import { write, waitTask, taskOk } from './api';
import { nodes, refresh, type Res } from './cluster.svelte';
import { ask, guestFacts, type Fact } from './confirm.svelte';
import { openMigrate } from './migrate.svelte';
import { tagged } from './naming';
import { need } from './rights.svelte';
import { plain } from './rights';
import type { Many } from '../app/tiles';

export async function power(all: Res[], op: 'start' | 'shutdown' | 'reboot', say: (text: string) => void): Promise<boolean> {
  const todo = all.filter((g) => (op === 'start' ? g.status !== 'running' : g.status === 'running'));
  const verb = { start: 'Start', shutdown: 'Shut down', reboot: 'Restart' }[op];
  if (!todo.length) { ask({ level: 'block', title: `Nothing to ${verb.toLowerCase()}`, body: `All ${all.length} selected guests are already ${op === 'start' ? 'running' : 'stopped'}.` }); return false; }
  if (op !== 'start') {
    const facts = await Promise.all(todo.map((g) => guestFacts(g.type as 'qemu' | 'lxc', g.node!, g.vmid!, false).then((f) => ({ g, f }))));
    const crit = facts.filter((x) => x.f.critical), ha = facts.filter((x) => x.f.ha), busy = facts.filter((x) => x.f.busy.length);
    const on = [...new Set(todo.map((g) => g.node!))];
    const list: Fact[] = [{ t: tagged(todo.map((g) => g.name ?? g.vmid).join(', '), todo.map((g) => g.name)) }];
    if (all.length > todo.length) list.push({ t: `${all.length - todo.length} already stopped, skipped` });
    if (crit.length) list.push({ k: 'w', t: `Tagged critical: ${crit.map((x) => x.g.name).join(', ')}` });
    if (ha.length && op === 'shutdown') list.push({ t: `HA keeps ${ha.map((x) => x.g.name).join(', ')} stopped until you start ${ha.length > 1 ? 'them' : 'it'}` });
    if (busy.length) list.push({ k: 'w', t: `A task is still running on ${busy.map((x) => x.g.name).join(', ')}` });
    const ok = await ask({ level: crit.length ? 'typed' : 'quick', name: on.length === 1 ? on[0] : String(todo.length), title: `${verb} ${todo.length} guest${todo.length > 1 ? 's' : ''} on ${on.join(', ')}?`,
      body: `One confirmation for the whole batch. They run four at a time.${crit.length ? (on.length === 1 ? ' Type the node name, since critical guests are included.' : ' Type how many there are, since critical guests are included.') : ''}`, facts: list, ok: `${verb} ${todo.length}` });
    if (!ok) return false;
  }
  let done = 0;
  const failed: string[] = [];
  const queue = [...todo];
  say(`${verb}: 0 of ${todo.length} done`);
  const worker = async () => {
    while (queue.length) {
      const g = queue.shift()!;
      try {
        const upid = await write<string>('POST', `/nodes/${g.node}/${g.type}/${g.vmid}/status/${op}`);
        const st = await waitTask(g.node!, upid, 600);
        if (!taskOk(st)) failed.push(`${g.name}: ${st === 'timeout' ? 'still running, see Tasks' : st}`);
      } catch (e) { failed.push(`${g.name}: ${plain(e)}`); }
      say(`${verb}: ${++done} of ${todo.length} done`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, todo.length) }, worker));
  await refresh();
  if (failed.length) ask({ level: 'block', title: `${failed.length} of ${todo.length} didn't ${verb.toLowerCase()}`, facts: failed.map((t) => ({ k: 'b' as const, t: tagged(t, todo.map((g) => g.name)) })) });
  return true;
}

/** What a list of guests offers for the ticked ones. Templates can only be moved, by hand. */
export const guestMany = (): Many<Res>[] => {
  const guest = (g: Res) => !g.template, may = (priv: string) => (g: Res) => need(priv, `/vms/${g.vmid}`);
  return [
    { label: 'Start', fits: guest, no: may('VM.PowerMgmt'), all: (l, say) => power(l, 'start', say) },
    { label: 'Shut down', fits: guest, no: may('VM.PowerMgmt'), all: (l, say) => power(l, 'shutdown', say) },
    { label: 'Restart', fits: guest, no: may('VM.PowerMgmt'), all: (l, say) => power(l, 'reboot', say) },
    ...(nodes().length > 1 ? [{ label: 'Migrate…', fits: guest, no: may('VM.Migrate'), all: (l: Res[]) => { openMigrate(l); return false; } }] : []),
  ];
};
