<script lang="ts">
  // Replication jobs with their last result, for the cluster or one guest.
  import { ListTile, type Btn, type Empty } from './tiles';
  import { need } from '../lib/rights.svelte';
  import { delRepl } from '../lib/editors';
  import { editReplication, everyText, replLog, runRepl, toggleRepl } from '../lib/replforms';
  import { ago, duration } from '../lib/format';
  import { guestName } from './pages/dc/common';

  let { jobs, guest = false, buttons = [], empty }: { jobs: any[] | null; guest?: boolean; buttons?: (Btn | false)[]; empty: Empty } = $props();
  const off = (j: any) => !!+(j.disable ?? 0);
  const may = (j: any) => need('VM.Replicate', `/vms/${j.guest}`);
  const took = (s: number) => (s < 60 ? `${Math.max(1, Math.round(s))} s` : duration(s));
  const acts = (j: any): [string, string, () => void, string?][] => [
    ...(j.node ? [...(off(j) ? [] : [['⟳', 'Run now', () => runRepl(j.node, j)]]), ['☰', 'Log', () => replLog(j.node, j, guestName(j.guest)), '']] : []) as [string, string, () => void, string?][],
    [off(j) ? '▶' : '⏸', off(j) ? 'Turn on' : 'Turn off', () => toggleRepl(j)]];
</script>

<ListTile title="Jobs" many={[{ label: 'Run now', fits: (j) => !!j.node && !off(j), no: may, run: (j) => runRepl(j.node, j) }, { label: 'Turn on', fits: off, no: may, run: toggleRepl }, { label: 'Turn off', fits: (j) => !off(j), no: may, run: toggleRepl }]} what="the replication jobs" path="/cluster/replication" rows={jobs} key={(j) => j.id} {buttons} {empty} off={off} cols={[
  !guest && { label: 'Guest', get: (j) => ({ obj: { vmid: j.guest }, text: guestName(j.guest) }) },
  { label: 'To', get: (j) => ({ obj: { node: j.target } }), search: true },
  { label: 'Schedule', get: (j) => [everyText(j.schedule) + (j.rate ? `, up to ${j.rate} MB/s` : ''), j.comment && { small: j.comment, br: true }] },
  { label: 'Last copy', get: (j) => [+(j.last_sync ?? 0) ? ago(j.last_sync) : 'never', !!j.duration && { small: `took ${took(+j.duration)}` }], sort: (j) => +(j.last_sync ?? 0), card: 'body' },
  { label: 'Next', get: (j) => !off(j) && !!j.next_sync && new Date(j.next_sync * 1000).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }), sort: (j) => (off(j) ? Infinity : +(j.next_sync ?? 0)), adv: true },
  { label: 'State', get: (j) => (off(j) ? { dot: 'o', text: 'off' } : j.pid ? { dot: 'u', text: 'copying' } : j.error ? [{ dot: 'b', text: +j.fail_count > 1 ? `failed ${j.fail_count} times` : 'failed' }, { text: j.error, tone: 'bad', br: true }] : { dot: '', text: 'on' }), card: 'body' },
]} filters={[['Failed', (j) => !off(j) && !!j.error], ['Off', off]]}
  acts={(j) => ({ no: may(j), label: j.id, extra: acts(j), edit: () => editReplication(j, guestName(j.guest)), del: () => delRepl(j, guestName(j.guest)) })} />
