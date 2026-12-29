<script lang="ts">
  // Requests to a node's API, newest first, from the log of its web server
  // (Proxmox VE 9.3 and later). A page of the log can hold no match although
  // older ones exist, so it says how far back it looked. The statistics count
  // the same log with the same filters; what is picked there filters both.
  import { plain } from '../../../lib/rights';
  import { ListTile, Page } from '../../tiles';
  import { get, ApiError } from '../../../lib/api';
  import { accessQuery, shortUri, type LogFilter, type LogPick } from '../../../lib/nodeopts';
  import { spanText, statusText } from '../../../lib/accessstats';
  import AccessStats from './AccessStats.svelte';

  let { node }: { node: string } = $props();
  let f = $state<LogFilter>({ q: '', method: '', only: '', hours: 24, pick: {} });
  let tab = $state('log');
  const stats = $derived(tab === 'stats');
  let again = $state(0);
  let rows = $state<any[]>([]);
  let next = $state<string>();
  let back = $state(0);
  let gaps = $state(false);
  let busy = $state(false);
  let loaded = $state(false);
  let err = $state('');
  let run = 0;

  async function load(more = false) {
    const mine = ++run;
    busy = true; err = '';
    try {
      const r = await get<any>(`/nodes/${node}/access-log?${accessQuery($state.snapshot(f), Date.now() / 1000, more ? next : undefined)}`);
      if (mine !== run) return;
      rows = more ? [...rows, ...r.entries] : r.entries;
      next = r['next-cursor']; back = r['searched-back-to'] ?? back;
      gaps = (more && gaps) || !!r.gaps?.length;
    } catch (e) {
      if (mine !== run) return;
      const old = e instanceof ApiError && (e.status === 501 || e.status === 404);
      err = old ? 'This needs Proxmox VE 9.3 or later on the node.' : plain(e);
      if (!more) { rows = []; next = undefined; }
    }
    busy = false; loaded = true;
  }
  // a new filter starts over, once typing pauses
  $effect(() => {
    void node; void again; void JSON.stringify(f);
    if (stats) return;
    const t = setTimeout(() => load(), 300);
    return () => { clearTimeout(t); run++; };
  });
  const picks = $derived.by(() => {
    const k = f.pick ?? {}, out: { key: keyof LogPick; text: string }[] = [];
    if (k.span) out.push({ key: 'span', text: spanText(...k.span) });
    if (k.user) out.push({ key: 'user', text: k.user === '-' ? 'Not signed in' : k.user });
    if (k.client) out.push({ key: 'client', text: `From ${k.client}` });
    if (k.group) out.push({ key: 'group', text: shortUri(k.group) });
    if (k.status) out.push({ key: 'status', text: statusText(String(k.status)) });
    return out;
  });
  const when = (t: number) => new Date(t * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const bad = (s: number | undefined) => (s ?? 0) >= 400;
</script>

<Page title="API access log" {node} tabs={[['log', 'Requests'], ['stats', 'Statistics']]} bind:tab buttons={[{ label: busy ? 'Reading…' : 'Refresh', run: () => again++, off: busy }]}
  sub="Who asked this node for what, from the standard page, Easyvisor, apps and other tools. Easyvisor's own refreshes show up here too.">
  {#snippet bar()}
    {#each [['', 'All'], ['errors', 'Errors'], ['signin', 'Failed sign-ins']] as [k, l] (k)}<button class="chip b" class:on={f.only === k} aria-pressed={f.only === k} onclick={() => (f.only = k as LogFilter['only'])}>{l}</button>{/each}
    <select bind:value={f.method} aria-label="Kind of request" disabled={f.only === 'signin'}><option value="">Any kind</option><option value="GET">Reading (GET)</option><option value="POST">Actions (POST)</option><option value="PUT">Changes (PUT)</option><option value="DELETE">Deletions (DELETE)</option></select>
    <select bind:value={f.hours} aria-label="How far back" disabled={!!f.pick?.span}><option value={1}>Last hour</option><option value={24}>Last day</option><option value={168}>Last week</option><option value={0}>Everything kept</option></select>
    <input type="search" placeholder="User, address or path…" bind:value={f.q} />
    {#each picks as p (p.key)}<button class="chip b on pick" title="Stop filtering by this" aria-label="Stop filtering by {p.text}" onclick={() => { delete f.pick![p.key]; }}>{p.text} ×</button>{/each}
  {/snippet}
  {#if stats}<AccessStats {node} {f} {again} bind:busy />
  {:else}
    <ListTile title="Requests" rows={loaded ? rows : null} error={err} key={(r) => String(rows.indexOf(r))} fixed search={0} cols={[
      { label: 'When', get: (r) => !!r.time && when(r.time) },
      { label: 'User', get: (r) => r['auth-id'] ?? 'not signed in' },
      { label: 'From', get: (r) => r.client },
      { label: 'Request', get: (r) => [{ text: r.method ?? '', strong: true }, r.uri ? shortUri(r.uri) : r['request-line'] ?? '—'], card: 'body' },
      { label: 'Result', get: (r) => ({ dot: bad(r.status) ? (r.status >= 500 ? 'b' : 'w') : '', text: r.status ?? '—' }), card: 'body' },
    ]} empty={{ title: 'No requests like this', text: back ? `Looked back to ${when(back)}.` : '' }} buttons={[!!next && { label: busy ? 'Reading…' : 'Look further back', run: () => load(true), off: busy }]}
      foot={[gaps && "A part of the log couldn't be read, so some requests may be missing."]} />
  {/if}
</Page>

<style>
  .b { border: 0; color: inherit; font: inherit; font-size: var(--fs-sm); }
  .b.on { background: var(--acc); color: var(--on-acc); }
  .pick { max-width: 100%; overflow-wrap: anywhere; }
</style>
