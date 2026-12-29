// Status dots for hypervisors, VMs and containers (docs/DESIGN-STANDARDS.md,
// "Status dots"). Every dot in the app comes from here.
import { said } from './lang';
import { cluster, type Res } from './cluster.svelte';

/** '' green ok · 'w' yellow needs attention · 'b' red critical · 'o' black off ·
 *  'x' disconnected (dark themes: black dot, red ring; light themes: red dot, black ring) · 'm' blue maintenance or odd-but-normal · 'u' purple locked or migrating */
export type DotState = '' | 'w' | 'b' | 'o' | 'x' | 'm' | 'u';
export type Status = { dot: DotState; text: string };

const LOCKS: Record<string, string> = { migrate: 'migrating', backup: 'backing up', snapshot: 'taking a snapshot', 'snapshot-delete': 'deleting a snapshot', rollback: 'rolling back', clone: 'cloning', create: 'being created', disk: 'changing a disk', suspending: 'hibernating', suspended: 'hibernated', mounted: 'disk mounted' };

/** `among`: where its hypervisor is looked up, for examples that aren't in the cluster. */
export function statusOf(r: Res | undefined, among: Res[] = cluster.resources): Status {
  if (!r) return { dot: 'x', text: 'not found' };
  if (r.type === 'node') {
    if (r.status === 'offline') return { dot: 'x', text: 'offline' };
    if (r.status !== 'online') return { dot: 'w', text: 'state unknown' };
    return r.hastate === 'maintenance' ? { dot: 'm', text: 'maintenance mode' } : { dot: '', text: 'online' };
  }
  const host = among.find((x) => x.type === 'node' && x.node === r.node);
  if (r.status === 'unknown' || (host && host.status !== 'online')) return { dot: 'x', text: host?.status === 'offline' ? `state unknown (${r.node} is offline)` : `state unknown (${r.node} doesn't report it)` };
  if (r.hastate === 'error') return { dot: 'b', text: 'HA error' };
  if (r.lock === 'suspended' || r.lock === 'suspending') return { dot: 'm', text: LOCKS[r.lock] };
  if (r.lock) return { dot: 'u', text: LOCKS[r.lock] ?? `locked (${r.lock})` };
  if (r.hastate === 'migrate' || r.hastate === 'relocate') return { dot: 'u', text: 'migrating' };
  if (r.status === 'paused' || r.status === 'suspended') return { dot: 'm', text: said(r.status) };
  if (r.hastate === 'freeze') return { dot: 'm', text: 'HA frozen' };
  if (r.hastate === 'fence' || r.hastate === 'recovery') return { dot: 'w', text: `HA ${said(r.hastate)}` };
  if (r.template) return { dot: 'o', text: 'template' };
  if (r.status === 'running') return { dot: '', text: 'running' };
  return { dot: 'o', text: said(r.status) ?? 'stopped' };
}

/** Find a hypervisor by name, or a guest by VM ID (or "qemu/100", "ct:100", "vm:100"). */
export function findObj(o: { node?: string; vmid?: number | string }): Res | undefined {
  if (o.vmid != null) { const id = String(o.vmid).replace(/^(qemu|lxc|vm|ct)[/:]/, ''); return cluster.resources.find((x) => (x.type === 'qemu' || x.type === 'lxc') && String(x.vmid) === id); }
  if (o.node) return cluster.resources.find((x) => x.type === 'node' && x.node === o.node);
}

/** A character dot for places that can only hold text (drop-down options). */
export const dotChar = (s: Status) => ({ '': '🟢', w: '🟡', b: '🔴', o: '⚫', x: '⭕', m: '🔵', u: '🟣' })[s.dot];
