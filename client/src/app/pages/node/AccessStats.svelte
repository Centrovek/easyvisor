<script lang="ts">
  // The API access log in numbers: how many requests when, and who, from where,
  // for what and with which result. Picking one narrows the log and the numbers.
  import { ChartTile, CustomTile, ListTile, NoticeTile, StatsTile } from '../../tiles';
  import { get, ApiError } from '../../../lib/api';
  import { plain } from '../../../lib/rights';
  import { shortUri, type LogFilter, type LogPick } from '../../../lib/nodeopts';
  import { coverage, oldestQuery, partsOf, roundUp, share, spanText, statsQuery, statusText, type Counts, type Stats, type Top, type TopRow } from '../../../lib/accessstats';

  let { node, f, again, busy = $bindable(false) }: { node: string; f: LogFilter; again: number; busy?: boolean } = $props();
  let s = $state.raw<Stats | null>(null);
  let err = $state('');
  let run = 0;

  async function load(q: LogFilter) {
    const mine = ++run, url = `/nodes/${node}/access-log/stats?`;
    busy = true; err = '';
    try {
      const now = Date.now() / 1000;
      let oldest: number | undefined;
      if (!q.hours && !q.pick?.span) {
        oldest = (await get<Stats>(url + oldestQuery))['searched-back-to'];
        if (mine !== run) return;
      }
      const r = await get<Stats>(url + statsQuery(q, now, oldest));
      if (mine !== run) return;
      s = r;
    } catch (e) {
      if (mine !== run) return;
      s = null;
      err = e instanceof ApiError && (e.status === 501 || e.status === 404) ? 'This needs Proxmox VE 9.3 or later on the node.' : plain(e);
    }
    busy = false;
  }
  $effect(() => {
    void node; void again;
    const q = $state.snapshot(f) as LogFilter;
    const t = setTimeout(() => load(q), 300);
    return () => { clearTimeout(t); run++; busy = false; };
  });

  const n = (x: number) => x.toLocaleString();
  const left = $derived(s ? coverage(s) : []);
  const bars = $derived(s?.histogram.counts ?? []);
  const top = $derived(roundUp(Math.max(0, ...bars.map((b) => b.requests))));
  const span = (i: number): [number, number] => { const h = s!.histogram, a = h.start + i * h.bucket; return [a, a + h.bucket - 1]; };
  const day = (t: number) => new Date(t * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const pick = (p: LogPick) => { f.pick = { ...f.pick, ...p }; };
  const PARTS = [{ label: 'No known error', color: 'var(--acc)' }, { label: 'Refused (400 to 499)', color: 'var(--warn)' }, { label: 'Failed (500 and up)', color: 'var(--bad)' }];

  type Table = { title: string; from?: boolean; results?: boolean; col: string; top: Top; name: (k?: string) => string; pick: (r: TopRow) => LogPick | null };
  const tables = $derived<Table[]>(s ? [
    { title: 'Users and API tokens', col: 'User', top: s['auth-ids'], name: (k) => k ?? 'not signed in', pick: (r) => ({ user: r.key ?? '-' }) },
    { title: 'Addresses', from: true, col: 'From', top: s.clients, name: (k) => k ?? 'unknown', pick: (r) => (r.key ? { client: r.key } : null) },
    { title: 'Requests for', col: 'Path', top: s['path-groups'], name: (k) => (k === undefined ? 'unknown' : shortUri(k)), pick: (r) => (r.key ? { group: r.key } : null) },
    { title: 'Results', results: true, col: 'Result', top: s.statuses, name: statusText, pick: (r) => (r.key ? { status: Number(r.key) } : null) },
  ] : []);
  const errors = (c: Partial<Counts>) => (c['client-errors'] ?? 0) + (c['server-errors'] ?? 0);
</script>

{#if err}<CustomTile title="Statistics" error={err} />
{:else}
  <StatsTile title="In numbers" sub={s && `${day(s.since)} to ${day(s.until)}`} items={s && [
    { label: 'Requests', val: n(s.total.requests) },
    { label: 'Refused (400 to 499)', val: n(s.total['client-errors']), sub: `${share(s.total['client-errors'], s.total.requests)} of requests` },
    { label: 'Failed (500 and up)', val: n(s.total['server-errors']), sub: `${share(s.total['server-errors'], s.total.requests)} of requests` },
    { label: 'Not signed in', val: n(s.total.unauthenticated), sub: `${share(s.total.unauthenticated, s.total.requests)} of requests` }]} foot={left} />
  {#if s && !s.total.requests}<NoticeTile title="No requests like this" text="Try a longer time or fewer filters." />
  {:else if s}
    <ChartTile title="Requests over time" max={top} fmt={n} parts={PARTS} onPick={(i) => pick({ span: span(i) })} ends={[day(s.histogram.start), day(s.histogram.start + bars.length * s.histogram.bucket)]}
      bars={bars.map((b, i) => { const p = partsOf(b); return { label: spanText(...span(i)), values: [p.ok, p.refused, p.failed], title: b.requests === 1 ? `${spanText(...span(i))}: 1 request, ${n(p.refused)} refused, ${n(p.failed)} failed` : `${spanText(...span(i))}: ${n(b.requests)} requests, ${n(p.refused)} refused, ${n(p.failed)} failed` }; })} />
    {#each tables as t (t.title)}
      <ListTile title={t.title} rows={t.top.rows} key={(r) => r.key ?? ''} sort={[1, -1]} pick={false} summary={(t.top.tracked ?? 0) > t.top.rows.length ? (t.top.truncated ? `top ${t.top.rows.length} of more than ${n(t.top.tracked!)}` : `top ${t.top.rows.length} of ${n(t.top.tracked!)}`) : ''} cols={[
        { label: t.col, get: (r) => { const p = t.pick(r); return [{ text: t.name(r.key), run: p ? () => pick(p) : undefined, title: p ? 'Show only these' : undefined }, { bar: { value: r.requests, max: s!.total.requests, warn: 101, bad: 101 } }]; } },
        { label: 'Requests', get: (r) => n(r.requests), sort: (r) => r.requests },
        !t.results && { label: 'Errors', get: (r) => n(errors(r)), sort: errors },
        t.from && { label: 'Not signed in', get: (r) => n(r.unauthenticated), sort: (r) => r.unauthenticated },
        { label: 'Last', get: (r) => day(r.last), sort: (r) => r.last, mute: true, hideNarrow: true },
      ]} foot={[!!t.top.others?.requests && `All others: ${n(t.top.others.requests)} requests`, !!t.top.truncated && 'There are more than Proxmox counts one by one, so a busy one may be among the others.']} />
    {/each}
    <ListTile title="Requests over time, as a table" adv pick={false} rows={bars.map((b, i) => ({ b, i })).filter((x) => x.b.requests)} key={(x) => String(x.i)} sort={[0, -1]} cols={[
      { label: 'Time', get: (x) => spanText(...span(x.i)), sort: (x) => x.i }, { label: 'Requests', get: (x) => n(x.b.requests), sort: (x) => x.b.requests },
      { label: 'Refused', get: (x) => n(x.b['client-errors']), sort: (x) => x.b['client-errors'] }, { label: 'Failed', get: (x) => n(x.b['server-errors']), sort: (x) => x.b['server-errors'] }]} />
  {/if}
{/if}
