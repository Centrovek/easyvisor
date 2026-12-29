// Back up several guests now, on one node or several: one task per node.
import { opt, write } from './api';
import { backupNowParams, mayExceed } from './backupmodes';
import type { Res } from './cluster.svelte';
import { ask } from './confirm.svelte';
import { openForm, type Opt } from './form.svelte';
import { tagged } from './naming';
import { need } from './rights.svelte';
import { plain } from './rights';

/** The storages every one of these nodes can back up to. */
export const onAll = (lists: string[][]): string[] => (lists[0] ?? []).filter((s) => lists.every((l) => l.includes(s)));

export async function backupAll(all: Res[]) {
  const l = all.filter((g) => !need('VM.Backup', `/vms/${g.vmid}`)), on = [...new Set(l.map((g) => g.node!))];
  if (!l.length) return void ask({ level: 'block', title: 'Nothing to back up', body: all.length ? need('VM.Backup', `/vms/${all[0].vmid}`) : 'This tile has no guests now.' });
  const stores = onAll((await Promise.all(on.map((n) => opt<any[]>(`/nodes/${n}/storage?content=backup&enabled=1`)))).map((x) => (x ?? []).map((s) => String(s.storage)))).filter((s) => !need('Datastore.AllocateSpace', `/storage/${s}`));
  if (!stores.length) return void ask({ level: 'block', title: 'No storage for these backups', body: `Backups need a storage that you may write to and that ${on.join(', ')} can reach.` });
  openForm({
    title: `Back up ${l.length} guest${l.length === 1 ? '' : 's'}`, ok: 'Back up',
    intro: `${l.map((g) => g.name ?? g.vmid).join(', ')}. They keep running. Follow it under Tasks.`,
    fields: [{ k: 'to', label: 'To', type: 'select', wide: true, options: stores.map((s): Opt => [s, s]) }],
    submit: async (v) => {
      const keep = await mayExceed(v.to);
      const failed: string[] = [];
      for (const n of on) await write('POST', `/nodes/${n}/vzdump`, backupNowParams(l.filter((g) => g.node === n).map((g) => g.vmid).join(','), v.to, 'snapshot', keep)).catch((e) => failed.push(`${n}: ${plain(e)}`));
      // where it did start, a second try would back up twice
      if (failed.length === on.length) throw new Error(failed.join(' · '));
      if (failed.length) ask({ level: 'block', title: "Some backups didn't start", facts: failed.map((t) => ({ k: 'b', t: tagged(t) })) });
    },
  });
}
