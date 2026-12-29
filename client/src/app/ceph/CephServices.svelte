<script lang="ts">
  // Monitors, managers and metadata servers, of the whole cluster or one node.
  import { ListTile } from '../tiles';
  import { extra } from './act';
  import { need } from '../../lib/rights.svelte';
  import type { Ceph } from '../../lib/ceph';
  import { KIND, type Kind, type Svc } from '../../lib/cephrules';
  import { addService, powerService, removeService } from '../../lib/cephforms';

  let { c, node, reload }: { c: Ceph; node?: string; reload: () => void } = $props();
  let busy = $state('');
  const kinds: Kind[] = ['mon', 'mgr', 'mds'];
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
  const key = (s: Svc) => s.kind + '.' + s.name;
  const rows = $derived(c.svcs.filter((s) => !node || s.host === node));
  /** An older version than the node has installed: it needs a restart to run the new one. */
  const old = (s: Svc) => !!s.ver && !!c.node[s.host]?.ver && c.node[s.host].ver !== s.ver;
  async function go(s: Svc, f: () => Promise<unknown>) {
    if (busy) return;
    busy = key(s);
    try { await f(); } finally { busy = ''; }
    reload();
  }
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', '/'));
</script>

<ListTile title="Services" delMany={false} rows={kinds.flatMap((k) => rows.filter((s) => s.kind === k))} {key} sort="given" cols={[
  { label: 'Service', get: (s) => [cap(KIND[s.kind]), s.name !== s.host && { small: s.name }], search: true },
  !node && { label: 'Node', get: (s) => ({ obj: { node: s.host } }), search: true },
  { label: 'State', get: (s) => (busy === key(s) ? { dot: 'u', text: 'working…' } : [{ dot: s.up ? '' : 'b', text: s.role }, old(s) && { chip: 'restart to update', title: `It still runs ${s.ver}; ${c.node[s.host].ver} is installed` }]), card: 'body' },
  { label: 'Version', get: (s) => s.ver, adv: true },
  { label: 'Address', get: (s) => s.addr, adv: true },
]} acts={(s) => ({ label: key(s), extra: s.up ? [extra('⟳', 'Restart', () => go(s, () => powerService(s, 'restart', c)), !!busy, no), extra('■', 'Stop', () => go(s, () => powerService(s, 'stop', c)), !!busy, no)] : [extra('▶', 'Start', () => go(s, () => powerService(s, 'start', c)), !!busy, no)],
  del: c.state === 'ok' ? () => go(s, () => removeService(s, c)) : undefined, noDel: busy ? 'Wait until the running action is done' : no })}
  buttons={(c.state === 'ok' ? kinds : c.state === 'down' && !c.unread.length && !c.svcs.length ? kinds.slice(0, 1) : []).map((k) => ({ label: `+ ${cap(KIND[k])}`, run: () => addService(k, c, node), no }))}
  empty={{ title: ['monitors', 'managers', 'metadata servers'].some((k) => c.unread.includes(k)) ? (c.waiting ? 'Waiting for Ceph…' : "Couldn't read the services") : node ? 'None on this node' : 'None' }} />
