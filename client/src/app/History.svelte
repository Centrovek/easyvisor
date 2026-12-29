<script lang="ts">
  // Graphs over an hour up to ten years, or live, for a node or a guest; part of a page of tiles.
  import { untrack } from 'svelte';
  import { ChartTile, NoticeTile } from './tiles';
  import { opt, poll } from '../lib/api';
  import { graphs, RANGES, type Range } from '../lib/graphs';
  import { never, recorded } from '../lib/livefeed.svelte';
  import { falseZero, fromStatus, LiveStats, rows as readings, STEP, type Sample } from '../lib/livestats';

  let { path, kind, now = null }: { path: string; kind: 'node' | 'guest'; /** the state the page reads every 2 seconds, for the live graphs */ now?: any } = $props();
  const KEY = 'ev_history_range', LIVE = 600;
  const first = (): Range | 'live' => { try { const r = localStorage[KEY]; return r === 'live' || RANGES.some(([k]) => k === r) ? r : 'hour'; } catch { return 'hour'; } };
  let range = $state<Range | 'live'>(first());
  const pick = (r: Range | 'live') => { range = r; try { localStorage[KEY] = r; } catch {} };
  let peak = $state(false);
  let rows = $state<any[] | null>(null);
  let lost = $state(false);

  $effect(() => {
    if (range === 'live') return;
    const url = `${path}/rrddata?timeframe=${range}&cf=${peak ? 'MAX' : 'AVERAGE'}`;
    let off = false;
    rows = null;
    const load = async () => { const r = await opt<any[]>(url); if (!off) { lost = !r; rows = r ?? rows ?? []; } };
    load();
    const t = setInterval(load, range === 'hour' ? 60000 : 300000);
    return () => { off = true; clearInterval(t); };
  });

  // Live: the last 10 minutes as Proxmox recorded them, then a point every 2 seconds.
  let fast = $state.raw<Sample[]>([]);
  /** A node's state has no network figures, so those keep coming from the recording. */
  let slow = $state.raw<Sample[]>([]);
  let ready = $state(false);
  let noPast = $state(false);
  /** The node's clock minus the browser's, found by comparing uptimes. */
  let ahead: number | null = null;
  $effect(() => {
    if (range !== 'live') return;
    const [, , node, type, vmid] = path.split('/'), id = type ? `${type}/${vmid}` : `node/${node}`;
    const past = new LiveStats();
    let off = false, busy = false, end = () => {};
    ready = false; noPast = false; fast = []; slow = []; ahead = null;
    const more = async (ask: Parameters<typeof recorded>[0]) => {
      if (busy) return;
      busy = true;
      try {
        past.addMetrics(await recorded(ask, node));
        if (!off) slow = [...past.samples(id)];
      } catch (e) { if (!off && never(e)) noPast = true; }
      busy = false;
    };
    more({ seconds: LIVE }).then(() => {
      if (off) return;
      fast = slow;
      ready = true;
      if (kind === 'node' && !noPast) end = poll(() => more(past.newest ? { since: past.newest } : { seconds: LIVE }), STEP * 1000);
    });
    return () => { off = true; end(); };
  });
  $effect(() => {
    const s = now;
    if (s && range === 'live' && ready) untrack(() => add(s));
  });
  function add(s: any) {
    const here = Date.now() / 1000, last = fast.at(-1);
    const joined = ahead === null;
    if (ahead === null) ahead = last?.uptime && s.uptime >= last.uptime ? last.t + (s.uptime - last.uptime) - here : 0;
    const x: Sample = { ...fromStatus(s, kind, here + ahead), joined };
    if (last && x.t - last.t < 1) return; // the page's own refresh and the 2-second one can come together
    if (falseZero(fast, x, kind)) x.cpu = x.iowait = undefined; // both are measured the same way
    fast = [...fast.filter((p) => p.t > x.t - LIVE - STEP), x];
  }

  const live = $derived.by(() => {
    if (range !== 'live') return [];
    const quick = readings(fast, kind), rec = readings(slow, kind);
    const main = graphs(quick, kind).map((g) => ({ ...g, times: quick.map((r) => r.time) }));
    if (kind === 'guest') return main;
    const net = graphs(rec, kind).at(-1)!; // Network, the last one
    return [...main.slice(0, -1), { ...net, times: rec.map((r) => r.time) }];
  });
  const when = (t?: number) => { if (!t) return ''; const d = new Date(t * 1000); return range === 'hour' || range === 'day' ? d.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }); };
</script>

<div class="hh"><h2>History</h2>
  <div class="filters"><button class="chip" class:on={range === 'live'} aria-pressed={range === 'live'} onclick={() => pick('live')}>Live</button>{#each RANGES as [k, label] (k)}<button class="chip" class:on={range === k} aria-pressed={range === k} onclick={() => pick(k)}>{label}</button>{/each}
    {#if range !== 'live'}<label class="sw"><input type="checkbox" bind:checked={peak} /><span></span>Peaks</label>{/if}</div>
  <span class="when">{#if range === 'live'}{noPast ? 'Up to 10 minutes, drawn while this page is open' : 'The last 10 minutes'}{:else if rows?.length}{when(rows[0].time)} to {when(rows[rows.length - 1].time)}{/if}</span></div>
{#if range === 'live'}
  {#each live as g (g.title)}{#if !(noPast && kind === 'node' && g.title === live.at(-1)?.title)}<ChartTile title={g.title} series={ready ? (g.series.some((s) => s.points.some((p) => p != null)) ? g.series : []) : null} times={g.times} window={LIVE} max={g.max} fmt={g.fmt} empty={{ title: kind === 'guest' && now && now.status !== 'running' ? 'Not running' : 'Waiting for the first figures' }} />{/if}{/each}
{:else if rows && !rows.length && lost}<NoticeTile kind="warn" text="Couldn't read the history just now." />
{:else if rows && !rows.length}<NoticeTile title="No history" text="Proxmox has no stats for this time." />
{:else}{#each graphs(rows ?? [], kind) as g (g.title)}<ChartTile title={g.title} series={rows && g.series} max={g.max} fmt={g.fmt} />{/each}{/if}

<style>
  .hh { flex: 1 0 100%; display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin-top: 6px; }
  h2 { margin: 0; font-size: 16px; }
  .filters { margin: 0; }
  .filters button { border: 0; font-family: inherit; color: inherit; }
  .when { margin-left: auto; color: var(--mute); font-size: var(--fs-sm); }
</style>
