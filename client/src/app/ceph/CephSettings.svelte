<script lang="ts">
  // Settings for planned work, and Ceph's own configuration, data map and log (read only).
  import { ListTile, LogTile, TextTile } from '../tiles';
  import { deniedWhy, need } from '../../lib/rights.svelte';
  import type { Ceph } from '../../lib/ceph';
  import { getAll, opt, PATIENCE } from '../../lib/api';
  import { editFlags, flagText, rolling } from '../../lib/cephforms';

  let { c, bulk }: { c: Ceph; bulk: boolean } = $props();
  const on = $derived((c.flags ?? []).filter((f) => f.value && f.value !== '0'));
  const VIEWS = [['conf', 'ceph.conf'], ['db', 'Saved in Ceph'], ['crush', 'Data map (CRUSH)'], ['log', 'Log']] as const;
  let view = $state<(typeof VIEWS)[number][0]>('conf');
  let text = $state<string | null>(null);
  let log = $state<{ n: number; t: string }[] | null>(null);
  let err = $state('');
  let db = $state<any[] | null>(null);

  /** The end of the log. Proxmox counts lines from the start, so it has to say how many there are first. */
  async function lastLines(path: string, n: number) {
    try {
      const { total = 0 } = await getAll<any[]>(`${path}?limit=1`, PATIENCE);
      return await opt<any[]>(`${path}?start=${Math.max(0, total - n)}&limit=${n}`, PATIENCE);
    } catch { return null; }
  }

  $effect(() => {
    const v = view, B = `/nodes/${c.via}/ceph`;
    let mine = true;
    text = null; db = null; log = null; err = '';
    (async () => {
      const r = v === 'conf' ? await opt<string>(B + '/cfg/raw', PATIENCE) : v === 'crush' ? await opt<string>(B + '/crush', PATIENCE) : v === 'db' ? await opt<any[]>(B + '/cfg/db', PATIENCE) : await lastLines(B + '/log', 500);
      if (!mine) return;
      if (!r) err = `Couldn't read it. ${deniedWhy(`${B}/${{ conf: 'cfg/raw', db: 'cfg/db', crush: 'crush', log: 'log' }[v]}`)}`.trim();
      else if (v === 'db') db = r as any[];
      else if (v === 'log') log = (r as any[]).map((l, n) => ({ n, t: String(l.t) })).reverse();
      else text = String(r);
    })();
    return () => { mine = false; };
  });
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', '/'));
</script>

<ListTile title="Planned work" pick={false} summary="" sort="given" rows={[
  { id: 'flags', name: c.flags === null ? c.waiting ? 'Waiting for Ceph…' : ["Couldn't read these settings.", deniedWhy('/cluster/ceph/flags')] : on.length ? { dot: 'w' as const, text: `On now: ${on.map((f) => f.name).join(', ')}` } : 'Nothing special is on', why: on.length ? on.map(flagText).join('. ') : 'For example, keep Ceph from moving data while you work on a node (noout).', label: 'Change…', run: editFlags },
  ...(bulk ? [{ id: 'rolling', name: 'Restart services one by one', why: 'After a Ceph update, so every service runs the new version.', label: 'Restart…', run: rolling }] : []),
]} cols={[{ label: 'What', get: (r) => [r.name, { small: r.why, br: true }] }, { label: 'Do', get: (r) => ({ text: r.label, run: r.run, no }) }]} />
{#snippet views()}<div class="views">{#each VIEWS as [k, l] (k)}<button class="chip" class:on={view === k} aria-pressed={view === k} onclick={() => (view = k)}>{l}</button>{/each}</div>{/snippet}
{#if view === 'db'}
  <ListTile title="Ceph's own configuration" rows={db} error={err} key={(x) => x.section + x.name + (x.mask ?? '')} actions={views} pick={false} cols={[
    { label: 'For', get: (x) => (x.mask ? `${x.section} (${x.mask})` : x.section) }, { label: 'Setting', get: (x) => x.name, mono: true, search: true }, { label: 'Value', get: (x) => x.value, mono: true, search: true },
  ]} empty={{ title: "Nothing is changed from Ceph's defaults" }} foot={['Proxmox only shows this here. To change it, use a shell on a node.']} />
{:else if view === 'log'}
  <LogTile title="Ceph's log" lines={log} error={err} errors foot={['The last 500 lines.']}>{#snippet bar()}{@render views()}{/snippet}</LogTile>
{:else}
  <TextTile title="Ceph's own configuration" mono text={text} error={err} actions={views} foot={['Proxmox only shows this here. To change it, use a shell on a node.']} />
{/if}

<style>
  .views { display: flex; flex-wrap: wrap; gap: 6px; }
  .views button { border: 0; color: inherit; font-family: inherit; }
  .views .on { background: var(--acc); color: var(--on-acc); }
</style>
