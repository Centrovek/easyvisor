<script lang="ts">
  // Backup jobs, and for every guest its latest backup, so a guest that isn't
  // in any job or whose last backup failed stands out.
  import { Page, ListTile, joined, type Cell, type Part } from '../../tiles';
  import { said } from '../../../lib/lang';
  import { backupsHidden, denied, need, unread } from '../../../lib/rights.svelte';
  import { editBackupJob, toggleBackupJob, delBackupJob, runBackupJob } from '../../../lib/editors';
  import { addBackupJob } from '../../../lib/creators';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { guests, type Res, cluster, refresh } from '../../../lib/cluster.svelte';
  import { backupOutcomes } from '../../../lib/backupruns';
  import { jobFor } from '../../../lib/backupjobs';
  import { size, ago } from '../../../lib/format';
  import { onlineNodes } from './common';

  let jobs = $state<any[] | null>(null);
  let latest = $state<Record<string, any>>({});
  let failed = $state<Record<string, any>>({});
  /** A backup storage couldn't be read, so finding no backup says nothing. */
  let missed = $state(false);

  const covered = (g: Res) => !!jobFor(jobs ?? [], g);
  const keep = (j: any) => j['prune-backups'] ? Object.entries(j['prune-backups']).map(([k, v]) => `${v} ${said(k.replace('keep-', ''))}`).join(', ') : 'storage default';

  async function load() {
    if (!cluster.loaded) await refresh(); // which nodes there are isn't known yet when the page is opened directly
    const [j, tasks] = await Promise.all([kept<any[]>('/cluster/backup'), kept<any[]>('/cluster/tasks')]);
    jobs = j ?? [];
    const l: Record<string, any> = {};
    const seen = new Set<string>();
    let miss = false;
    await Promise.all(onlineNodes().map(async (node) => {
      const S = `/nodes/${node}/storage`, st = (await kept<any[]>(`${S}?content=backup`)) ?? [];
      if (!st.length && unread(S)) miss = true;
      await Promise.all(st.filter((s) => s.active).map(async (s) => {
        const key = s.shared ? s.storage : `${node}/${s.storage}`;
        if (seen.has(key)) return;
        seen.add(key);
        const files = (await kept<any[]>(`${S}/${s.storage}/content?content=backup`)) ?? [];
        if (!files.length && unread(`${S}/${s.storage}/content`)) miss = true;
        for (const b of files)
          if (b.vmid && (!l[b.vmid] || b.ctime > l[b.vmid].ctime)) l[b.vmid] = { ...b, storage: s.storage };
      }));
    }));
    latest = l; missed = miss;
    const f: Record<string, any> = {};
    for (const [id, { ok, task }] of await backupOutcomes(tasks ?? [])) { if (ok) delete f[id]; else f[id] = task; }
    failed = f;
  }
  $effect(() => live(load));
  /** Why some of a guest's backups may be left out. */
  const unsure = (g: Res) => backupsHidden(g.vmid);
  const left = $derived(guests().map(unsure).find(Boolean) ?? '');
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', '/'));
  const list = (ids: unknown): Cell => joined(String(ids ?? '').split(',').filter(Boolean).map((vmid) => ({ obj: { vmid } })));
  const what = (j: any): Cell => (j.all ? (j.exclude ? ['every guest except', list(j.exclude)] : 'every guest') : j.pool ? `pool ${j.pool}` : list(j.vmid));
  function status(g: Res): Part | null {
    const f = failed[String(g.vmid)], b = latest[g.vmid!];
    if (f) return { dot: 'b', text: `Last run failed: ${f.status}` };
    if (denied('/cluster/backup') || (!jobs?.length && unread('/cluster/backup'))) return b ? { dot: '', text: 'Has a backup' } : null;
    if (!covered(g)) return { dot: 'w', text: 'Not in any job' };
    return b ? { dot: '', text: 'OK' } : missed ? { dot: 'o', text: "In a job, but its backups couldn't be read" } : unsure(g) ? { dot: 'o', text: 'In a job, no backup you can see' } : { dot: 'w', text: 'In a job, no backup yet' };
  }
</script>

<Page title="Backups" buttons={[{ label: '+ Schedule', run: () => addBackupJob(), no, look: 'main' }]}>
  <ListTile title="Schedules" rows={jobs} what="the backup jobs" path="/cluster/backup" sort="given" off={(j) => j.enabled === 0} many={[{ label: 'Turn on', fits: (j) => j.enabled === 0, no: () => no, run: toggleBackupJob }, { label: 'Turn off', fits: (j) => j.enabled !== 0, no: () => no, run: toggleBackupJob }, { label: 'Run now', no: () => no, run: runBackupJob }]} cols={[
    { label: 'When', get: (j) => [j.schedule ?? j.starttime ?? '', j.comment && { small: j.comment, br: true }] },
    { label: 'What', get: what },
    { label: 'To', get: (j) => j.storage }, { label: 'Keeps', get: keep }, { label: 'State', get: (j) => (j.enabled === 0 ? 'off' : 'on') },
  ]} acts={(j) => ({ no, label: j.id, extra: [['⏵', 'Run now', () => runBackupJob(j)], [j.enabled === 0 ? '▶' : '⏸', j.enabled === 0 ? 'Turn on' : 'Turn off', () => toggleBackupJob(j)]], edit: () => editBackupJob(j), del: () => delBackupJob(j) })}
    empty={{ title: 'No backup jobs', text: 'Guests are only backed up when someone does it by hand.' }} />
  <ListTile title="Guests" rows={jobs && guests()} key={(g) => g.type + g.vmid} link={(g) => `${g.type === 'qemu' ? 'vm' : 'ct'}/${g.vmid}/backups`} cols={[
    { label: 'Guest', get: (g) => ({ obj: { r: g }, id: true }) },
    { label: 'Last backup', get: (g) => { const b = latest[g.vmid!]; return b ? ago(b.ctime) : unsure(g) ? 'none you can see' : missed ? "couldn't be read" : 'never'; }, sort: (g) => latest[g.vmid!]?.ctime ?? 0 },
    { label: 'Size', get: (g) => latest[g.vmid!] && size(latest[g.vmid!].size), sort: (g) => latest[g.vmid!]?.size ?? 0 },
    { label: 'Where', get: (g) => latest[g.vmid!]?.storage },
    { label: 'Status', get: status },
  ]} filters={[['Needs a look', (g) => { const s = status(g); return !!s?.dot && s.dot !== 'o'; }]]}
    empty={{ title: `No guests${need('VM.Audit', '/vms') ? ' that you can see' : ''}` }} foot={[left && `Some backups are left out here. ${left}`]} />
</Page>
