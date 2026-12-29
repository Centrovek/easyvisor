<script lang="ts">
  // Backups of this guest on every backup storage, which job covers it,
  // Back up now (it only asks when the mode interrupts a running guest), and
  // restore, files, notes, protect and delete for each backup.
  import { Buttons, CustomTile, ListTile, Page } from '../../tiles';
  import { backupActs, backupMany, restoreLink } from '../../rowacts';
  import { backupsHidden, denied, need, unread } from '../../../lib/rights.svelte';
  import Obj from '../../Obj.svelte';
  import { kept, write, waitTask, taskOk } from '../../../lib/api';
  import { guestOf, base, kv, live, backupsOf, type Kind } from '../../../lib/guest.svelte';
  import { jobFor } from '../../../lib/backupjobs';
  import { size } from '../../../lib/format';
  import { ask, guestFacts } from '../../../lib/confirm.svelte';
  import { BACKUP_MODES, COMPRESSIONS, modeEffect, backupNowParams, mayExceed, whyFailed } from '../../../lib/backupmodes';

  let { kind, vmid }: { kind: Kind; vmid: string } = $props();
  const g = $derived(guestOf(kind, vmid));

  let backups = $state<any[]>([]);
  let jobs = $state<any[]>([]);
  let stores = $state<{ storage: string; type?: string }[]>([]);
  let cfg = $state<any>(null);
  let target = $state('');
  let mode = $state('snapshot');
  let compress = $state('zstd');
  let loaded = $state(false);
  /** A backup storage couldn't be read, so there may be more. */
  let missed = $state(false);
  let off = $state<string[]>([]);
  let busy = $state(false);

  async function load() {
    const gg = guestOf(kind, vmid);
    if (!gg) return;
    const [b, j, s, c] = await Promise.all([backupsOf(gg.node!, gg.vmid!), kept<any[]>('/cluster/backup'), kept<any[]>(`/nodes/${gg.node}/storage?content=backup&enabled=1`), kept(base(kind, gg) + '/config')]);
    backups = b; missed = b.missed; off = b.off; jobs = j ?? []; cfg = c;
    stores = (s ?? []).filter((x) => !need('Datastore.AllocateSpace', `/storage/${x.storage}`));
    if (!target || !stores.some((x) => x.storage === target)) target = stores[0]?.storage ?? '';
    loaded = true;
  }
  $effect(() => live(load));

  // Proxmox Backup Server always gets zstd, as in Proxmox's own interface
  const onPbs = $derived(stores.find((x) => x.storage === target)?.type === 'pbs');
  const job = $derived(g && jobFor(jobs, g));
  const skipped = $derived(kind === 'ct' && cfg ? Object.entries(cfg).filter(([k, v]) => /^mp\d+$/.test(k) && kv(v).backup !== '1').map(([, v]) => kv(v).mp) : []);
  const hidden = $derived(denied('/cluster/backup') || !!need('Sys.Audit', '/'));
  const lost = $derived(!jobs.length && unread('/cluster/backup'));
  /** Why the user may not see all backups. */
  const partial = $derived(backupsHidden(vmid));
  const when = (t: number) => new Date(t * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  async function backupNow() {
    if (!g || !target) return;
    // what was picked when the button was pressed, whatever changes while asking
    const to = target, how = mode, packed = onPbs ? 'zstd' : compress;
    busy = true;
    try {
      if (how !== 'snapshot') {
        const f = await guestFacts(g.type as 'qemu' | 'lxc', g.node!, g.vmid!, false);
        const name = g.name ?? String(g.vmid);
        if (f.running && !(await ask({ level: f.critical ? 'typed' : 'quick', name, title: `Back up ${name} in ${how} mode?`, body: modeEffect(how, kind), ok: 'Back up',
          facts: f.critical ? [{ k: 'w', t: 'Tagged critical' }] : [] }))) { busy = false; return; }
      }
      const upid = await write<string>('POST', `/nodes/${g.node}/vzdump`, backupNowParams(g.vmid!, to, how, await mayExceed(to), packed));
      const st = await waitTask(g.node!, upid, 3600);
      if (st === 'timeout') await ask({ level: 'block', title: 'Still backing up', body: 'It has been running for an hour; see Tasks.' });
      else if (!taskOk(st)) {
        const log = await kept<{ t: string }[]>(`/nodes/${g.node}/tasks/${encodeURIComponent(upid)}/log?limit=5000`);
        await ask({ level: 'block', title: "The backup didn't finish", body: whyFailed((log ?? []).map((l) => l.t), st) });
      }
    } catch (e) { await ask({ level: 'block', title: 'Backup failed', body: (e as Error).message }); }
    busy = false;
    load();
  }
</script>

<Page title="Backups" guest={{ kind, vmid }} sub={[{ dot: job ? '' : hidden || lost ? 'o' : 'w', text: job ? `Covered by job “${job.id}” · ${job.schedule ?? ''} · on ${job.storage ?? ''}` : hidden ? 'You may not see whether a backup job covers this guest' : lost ? "Couldn't check whether a backup job covers this guest" : 'No backup job covers this guest' }, !!skipped.length && `· ${skipped.map((m) => 'mount ' + m).join(', ')} not included`]}>
  <!-- custom: choices that belong to one button, not data -->
  <CustomTile title="Back up now" foot={[!!stores.length && (g?.status === 'running' ? modeEffect(mode, kind) : 'It is off, so the mode makes no difference.')]}>
    {#if stores.length}
      <div class="now">
        <label>To <select bind:value={target}>{#each stores as s (s.storage)}<option>{s.storage}</option>{/each}</select></label>
        <label>Mode <select bind:value={mode}>{#each BACKUP_MODES as [m, l] (m)}<option value={m}>{l}</option>{/each}</select></label>
        {#if !onPbs}<label>Compression <select bind:value={compress}>{#each COMPRESSIONS as [c, l] (c)}<option value={c}>{l}</option>{/each}</select></label>{/if}
        <Buttons list={[{ label: busy ? 'Backing up…' : 'Back up now', run: backupNow, no: need('VM.Backup', `/vms/${vmid}`) || need('Datastore.AllocateSpace', `/storage/${target}`), off: busy, look: 'main' }]} />
      </div>
    {:else if g?.node && unread(`/nodes/${g.node}/storage`)}<div class="none">Couldn't read the storage just now.</div>
    {:else}<div class="none">No storage on {#if g?.node}<Obj node={g.node} />{/if} {need('Datastore.AllocateSpace', '/storage') ? 'that you may back up to' : 'takes backups'}.</div>{/if}
  </CustomTile>
  <ListTile title="Backups" error={loaded && missed && !backups.length ? "Couldn't read the backups just now." : ''} rows={loaded ? backups : null} key={(b) => b.volid} many={backupMany((b: any) => !!g?.node && { ...b, node: g.node }, load)} sort={[0, -1]} cols={[
    { label: 'When', get: (b) => [when(b.ctime), !!b.protected && { chip: 'Protected', title: "It can't be deleted until you unprotect it" }], sort: (b) => b.ctime },
    { label: 'Size', get: (b) => size(b.size), sort: (b) => b.size ?? 0 },
    { label: 'Storage', get: (b) => b.storage, search: true },
    { label: 'Format', get: (b) => b.format, adv: true },
    { label: 'Note', get: (b) => b.notes, search: true },
    { label: 'Use it', get: (b) => g?.node && restoreLink({ ...b, node: g.node }, 'over', load) },
  ]} acts={(b) => g?.node && backupActs({ ...b, node: g.node }, load)} empty={{ title: partial ? 'No backups that you can see' : 'No backups yet', text: partial || (off.length ? `There may be some on ${off.join(', ')}, which can't be reached now.` : undefined) }} />
</Page>

<style>
  .now { display: flex; gap: 8px 14px; align-items: center; flex-wrap: wrap; }
  .now label, .none { color: var(--mute); }
  .now select { margin-left: 6px; padding: 6px 8px; background: var(--bg); border: 1px solid var(--line); border-radius: var(--r-sm); color: var(--text); font: inherit; }
</style>
