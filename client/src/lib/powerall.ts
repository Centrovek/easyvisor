// Start, shut down or pause many guests on any node in one go. Proxmox does
// it as one task that works through the list.
import { write } from './api';
import { cluster, guests, type Res } from './cluster.svelte';
import { ask } from './confirm.svelte';
import { openForm, list, type Field, type Opt } from './form.svelte';
import { tagged } from './naming';
import { statusOf, dotChar } from './status';
import { powerState } from './power';
import { num } from './editors';

export type AllOp = 'start' | 'shutdown' | 'suspend' | 'hibernate';
/** Guests the action makes sense for. Containers can't be paused or hibernated. */
export function fits(op: AllOp, g: Res): boolean {
  if (g.lock && !(op === 'start' && g.lock === 'suspended')) return false;
  const s = powerState(g);
  if (op === 'start') return s === 'off' || s === 'paused' || s === 'hibernated';
  return op === 'shutdown' ? s === 'on' : s === 'on' && g.type === 'qemu';
}
const tagsOf = (g: Res) => String(g.tags ?? '').split(/[;,\s]+/).filter(Boolean);
const isCritical = (g: Res) => tagsOf(g).includes('critical');
/** The guests the "Only" filters leave. */
export const narrow = (gs: Res[], v: { node?: string; tag?: string; pool?: string; ha?: string }) => gs.filter((g) => (!v.node || g.node === v.node) && (!v.tag || tagsOf(g).includes(v.tag)) && (!v.pool || g.pool === v.pool) && (!v.ha || !!g.hastate === (v.ha === 'yes')));
/** Storages that can hold saved memory on every one of these nodes: one is used for all the guests. */
export function memoryStores(res: Res[], on: string[]): string[] {
  const has = new Map<string, Set<string>>();
  for (const s of res) if (s.type === 'storage' && s.storage && s.node && s.status === 'available' && String(s.content ?? '').split(',').includes('images')) has.set(s.storage, (has.get(s.storage) ?? new Set()).add(s.node));
  return [...has].filter(([, at]) => on.every((n) => at.has(n))).map(([s]) => s).sort();
}
const VERB: Record<AllOp, string> = { start: 'Start', shutdown: 'Shut down', suspend: 'Pause', hibernate: 'Hibernate' };
const count = (n: number) => `${n} guest${n === 1 ? '' : 's'}`;

export function powerAllForm(kind: 'hv' | 'vm' | 'ct') {
  const pool = () => guests().filter((g) => kind === 'hv' || g.type === (kind === 'vm' ? 'qemu' : 'lxc'));
  const names = (f: (g: Res) => (string | undefined)[]) => [...new Set(pool().flatMap(f))].filter((x): x is string => !!x).sort((a, b) => a.localeCompare(b));
  const only = (k: string, label: string, all: string, l: string[]): Field[] => (l.length > (k === 'node' ? 1 : 0) ? [{ k, label, type: 'select', options: [['', all], ...l.map((x): Opt => [x, x])] }] : []);
  const op = (v: Record<string, string>) => (v.op || 'start') as AllOp;
  openForm({
    title: kind === 'vm' ? 'Start or stop many VMs' : kind === 'ct' ? 'Start or stop many containers' : 'Start or stop many guests',
    ok: (v) => `${VERB[op(v)]} ${count(list(v.vms).length)}`, danger: (v) => op(v) !== 'start', long: true,
    warn: (v) => (op(v) === 'shutdown' && v.force ? 'A guest that takes too long is stopped by force, and can lose unsaved data.' : undefined),
    fields: [
      { k: 'op', label: 'Do', type: 'select', options: [['start', 'Start or resume'], ['shutdown', 'Shut down'], ...(kind === 'ct' ? [] : [['suspend', 'Pause (stays in memory)'], ['hibernate', 'Hibernate (memory saved to disk)']] as Opt[])] },
      { k: 'workers', label: 'At once', def: '4', check: num(1, 64) },
      ...only('node', 'Only on node', 'any node', names((g) => [g.node])), ...only('tag', 'Only with tag', 'any tag', names(tagsOf)), ...only('pool', 'Only in pool', 'any pool', names((g) => [g.pool])),
      ...(pool().some((g) => g.hastate) ? [{ k: 'ha', label: 'Managed by HA', type: 'select', options: [['', 'either way'], ['yes', 'only those'], ['no', 'only the others']] } as Field] : []),
      { k: 'vms', label: 'Guests', type: 'multi', req: true, cell: (x) => { const r = guests().find((g) => String(g.vmid) === x); return r && [{ obj: { r }, id: true }, 'on', { obj: { node: r.node } }, isCritical(r) && { chip: 'critical' }]; }, options: (v) => narrow(pool(), v).filter((g) => fits(op(v), g)).map((g): Opt => [String(g.vmid), `${dotChar(statusOf(g))} ${g.name} (${g.vmid}) on ${g.node}${isCritical(g) ? ', critical' : ''}`]), help: 'Only guests this makes sense for are listed' },
      { k: 'state', label: 'Save memory on', type: 'select', show: (v) => op(v) === 'hibernate', options: (v) => [['', "each VM's own setting"], ...memoryStores(cluster.resources, guests().filter((g) => list(v.vms).includes(String(g.vmid))).map((g) => g.node!)).map((x): Opt => [x, x])], help: 'Storages every chosen VM can reach' },
      { k: 'timeout', label: 'Give each', unit: 's', show: (v) => op(v) === 'shutdown', def: '180', check: num(1, 7200), help: "Unless the guest's own options say otherwise" },
      { k: 'force', label: 'Then stop it by force', type: 'check', show: (v) => op(v) === 'shutdown', def: '1' },
    ],
    submit: async (v) => {
      const o = op(v), ids = list(v.vms), crit = guests().filter((g) => ids.includes(String(g.vmid)) && isCritical(g));
      if (o !== 'start' && crit.length && !(await ask({ level: 'typed', title: `${VERB[o]} guests tagged critical?`, body: tagged(crit.map((g) => g.name).join(', '), crit.map((g) => g.name)), name: crit[0].name ?? String(crit[0].vmid), ok: VERB[o], danger: true }))) throw new Error('Nothing was done.');
      const p = { vms: ids, 'max-workers': v.workers || 4 };
      return write<string>('POST', `/cluster/bulk-action/guest/${o === 'hibernate' ? 'suspend' : o}`, o === 'shutdown' ? { ...p, timeout: v.timeout || 180, 'force-stop': v.force ? 1 : 0 } : o === 'hibernate' ? { ...p, 'to-disk': 1, ...(v.state ? { statestorage: v.state } : {}) } : p);
    },
  });
}
