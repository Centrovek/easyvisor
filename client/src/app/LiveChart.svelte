<script lang="ts">
  // A dashboard graph that moves: the last minutes of CPU, memory, network or
  // disk use. Hypervisors shows a line per node; VMs and Containers show all
  // guests of their kind together. `only` picks guests: a line each when they
  // are few, else together.
  import { ChartTile, type Frame } from './tiles';
  import { need } from '../lib/rights.svelte';
  import { cluster, guests, nodes, type Res } from '../lib/cluster.svelte';
  import { feed, follow, stats } from '../lib/livefeed.svelte';
  import { cores, cpuShare, mean, memory, memShare, most, rate, type Counter } from '../lib/livestats';
  import { decimal, size } from '../lib/format';

  // Named after their dashboard tiles: a plain word such as "disk" would be translated.
  type Live = 'lcpu' | 'lmem' | 'lnet' | 'ldisk';
  let { what, of, only, note = true, ...frame }: Frame & { what: Live; of: 'hv' | 'vm' | 'ct'; /** only these guests */ only?: Res[]; /** say why there is no past, when there is none */ note?: boolean } = $props();
  /** It is about the nodes themselves. */
  const hosts = $derived(of === 'hv' && !only);
  $effect(() => follow());

  /** More lines than this can't be told apart. */
  const LINES = 4;
  const TITLE = { lcpu: 'CPU now', lmem: 'Memory now', lnet: 'Network now', ldisk: 'Disk now' };
  const seconds = $derived(feed.minutes * 60);
  const percent = (n: number) => `${decimal(n)}%`;
  const perSecond = (n: number) => `${size(n)}/s`;
  const names = $derived(nodes().map((n) => n.node!));
  /** The guests this is about, as far as the user may see them. */
  const mine = $derived(only ?? guests().filter((g) => of === 'hv' || g.type === (of === 'vm' ? 'qemu' : 'lxc')));
  /** Why nothing can be shown, when that is for want of a right: Proxmox then lists nodes without figures, and guests not at all. */
  const unseen = $derived.by(() => {
    if (feed.from !== 'list' || !cluster.loaded) return '';
    if (hosts && (what === 'lcpu' || what === 'lmem')) return names.length && names.every((n) => need('Sys.Audit', `/nodes/${n}`)) ? need('Sys.Audit', '/nodes') : '';
    return mine.length || only ? '' : need('VM.Audit', '/vms');
  });
  /** Figures are on their way, not missing for good. */
  const coming = $derived(feed.from === 'list' && (hosts && (what === 'lcpu' || what === 'lmem') ? true : mine.some((g) => g.status === 'running')));
  const nothing = $derived(
    feed.failed && !feed.tick ? { title: "Can't get the figures", text: 'Trying again every 10 seconds.' }
    : unseen ? { title: 'No access', text: unseen }
    : coming ? { title: 'Collecting…', text: 'The first line shows after about 20 seconds.' }
    : { title: 'Nothing is running' });
  const guestIds = () => (only ? only.map((g) => g.id) : hosts ? [...stats.ids('qemu'), ...stats.ids('lxc')] : stats.ids(of === 'vm' ? 'qemu' : 'lxc'));
  const traffic = (ids: string[], a: [string, Counter], b: [string, Counter]) => [a, b].map(([label, k]) => ({ label, points: stats.series(ids, seconds, (l, i) => rate(l, i, k)) }));

  const lines = $derived.by(() => {
    if (!feed.tick) return null;
    if (what === 'lnet') return traffic(hosts && feed.from === 'history' ? stats.ids('node') : guestIds(), ['incoming', 'netin'], ['outgoing', 'netout']);
    if (what === 'ldisk') return traffic(guestIds(), ['read', 'diskread'], ['written', 'diskwrite']);
    if (only && only.length > 1 && only.length <= LINES) return only.map((g) => ({ label: g.name ?? String(g.vmid), obj: { vmid: g.vmid }, points: stats.series([g.id], seconds, what === 'lcpu' ? cores : memory) }));
    if (!hosts) return [{ label: 'used', points: stats.series(guestIds(), seconds, what === 'lcpu' ? cores : memory) }];
    const f = what === 'lcpu' ? cpuShare : memShare;
    if (names.length <= LINES) return names.map((n) => ({ label: n, obj: { node: n }, points: stats.series([`node/${n}`], seconds, f) }));
    const ids = names.map((n) => `node/${n}`);
    return [{ label: 'average of all nodes', points: stats.series(ids, seconds, f, mean) }, { label: 'busiest node', points: stats.series(ids, seconds, f, most) }];
  });
  const fmt = $derived(what === 'lnet' || what === 'ldisk' ? perSecond : hosts ? percent : what === 'lmem' ? size : (n: number) => `${decimal(n, 2)} cores`);
  /** Whose traffic it is, where that isn't plain from the page. */
  const whose = $derived(hosts && (what === 'ldisk' || (what === 'lnet' && feed.from === 'list')) ? 'all guests' : hosts && what === 'lnet' ? 'all nodes' : '');
  const has = $derived(lines?.some((l) => l.points.some((p) => p != null)));
  const short = $derived(note && feed.from === 'list' ? (need('Sys.Audit', '/') ? 'Drawn while this page is open. Seeing the minutes before takes Sys.Audit on /.' : 'Drawn while this page is open: this Proxmox VE version keeps no short history.') : '');
</script>

<ChartTile {...frame} title={frame.title || TITLE[what]} summary={feed.paused ? 'paused' : feed.failed ? 'not updating' : whose || (only ? `${only.length} guest${only.length === 1 ? '' : 's'}` : '')} series={feed.failed && !feed.tick ? [] : lines && !has ? [] : lines} times={feed.tick ? stats.times(seconds) : undefined} window={seconds}
  max={hosts && (what === 'lcpu' || what === 'lmem') ? 100 : undefined} {fmt} foot={[!unseen && short]}
  empty={only && !only.length ? { title: 'No guests to show' } : nothing} />
