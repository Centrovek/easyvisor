<script lang="ts">
  // Tile gallery: one example of every tile type, on live
  // cluster data where there is some. Read-only: buttons only show what a tile
  // can offer.
  import { Page, StepsTile, ChangesTile, LogTile, DiagramTile, ListTile, FactsTile, StatsTile, MeterTile, BreakdownTile, ChartTile, MatrixTile, LanesTile, NoticeTile, TextTile, ConsoleTile, CustomTile, GuideTile, MarksTile, Beside } from '../../tiles';
  import type { Col, Fact, Step } from '../../tiles';
  import { get, opt } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { cluster, nodes, guests, type Res } from '../../../lib/cluster.svelte';
  import { consoleUrl } from '../../../lib/consoles.svelte';
  import { size, duration, pct } from '../../../lib/format';
  import { go } from '../../router.svelte';
  import { statusOf, dotChar } from '../../../lib/status';
  import { ask } from '../../../lib/confirm.svelte';

  const show = (what: string) => ask({ level: 'block', title: 'Example only', body: `${what}: on a real page this would open the edit or delete flow.` });
  const gl = $derived(cluster.loaded ? guests() : null);
  const nl = $derived(cluster.loaded ? nodes() : null);
  const path = (g: Res) => `${g.type === 'qemu' ? 'vm' : 'ct'}/${g.vmid}`;

  const cols: Col<Res>[] = [
    { label: 'Name', get: (g) => ({ obj: { r: g } }) },
    { label: 'ID', get: (g) => g.vmid, mute: true },
    { label: 'Type', get: (g) => (g.type === 'qemu' ? 'VM' : 'CT'), card: 'tag' },
    { label: 'Node', get: (g) => ({ obj: { node: g.node } }) },
    { label: 'Memory', get: (g) => [`${size(g.mem)} / ${size(g.maxmem)}`, { bar: { value: g.mem ?? 0, max: g.maxmem ?? 1 } }], sort: (g) => g.maxmem ?? 0, hideNarrow: true },
    { label: 'Up', get: (g) => (g.uptime ? duration(g.uptime) : '—'), sort: (g) => g.uptime ?? 0, hideNarrow: true },
  ];

  // no card spec: cards are made from the columns
  const ncols: Col<Res>[] = [
    { label: 'Node', get: (n) => ({ obj: { r: n } }) },
    { label: 'Status', get: (n) => n.status },
    { label: 'CPU', get: (n) => Math.round((n.cpu ?? 0) * 100) + '%' },
    { label: 'Memory', get: (n) => `${pct(n.mem ?? 0, n.maxmem ?? 0)}%` },
    { label: 'Up', get: (n) => (n.uptime ? duration(n.uptime) : '—') },
  ];

  let opts = $state<any>(null);
  async function load() {
    opts = (await opt<any>('/cluster/options')) ?? {};
  }
  $effect(() => { if (cluster.loaded) return live(load); });
  const st = $derived(gl && gl.map((g) => ({ label: g.name ?? String(g.vmid), value: g.maxdisk ?? 0, obj: { vmid: g.vmid } })).filter((x) => x.value > 0));

  const shell = $derived(nl?.find((n) => n.status === 'online')?.node);
  const facts = $derived<Fact[] | null>(opts && [
    { label: 'Keyboard layout', val: opts.keyboard, def: 'English (US)', group: 'General' },
    { label: 'Console viewer', help: 'What opens when you click Console', val: opts.console, def: 'noVNC', group: 'General', acts: { edit: () => show('Edit the console viewer') } },
    { label: 'Migration network', val: opts.migration?.network, def: 'same as cluster', group: 'Migration & HA' },
    { label: 'Runs on', val: { obj: { node: shell } }, group: 'Migration & HA' },
  ]);
  const stats = $derived(gl && nl && [
    { label: 'Nodes online', val: `${nl.filter((n) => n.status === 'online').length}/${nl.length}`, dot: (nl.every((n) => n.status === 'online') ? '' : 'w') as '' | 'w' },
    { label: 'Guests running', val: gl.filter((g) => g.status === 'running').length, sub: `of ${gl.length}` },
    { label: 'VMs', val: gl.filter((g) => g.type === 'qemu').length },
    { label: 'Containers', val: gl.filter((g) => g.type === 'lxc').length },
  ]);
  const bars = $derived(nl && nl.filter((n) => n.status === 'online').flatMap((n) => [
    { label: 'memory', obj: { node: n.node }, value: n.mem ?? 0, max: n.maxmem ?? 1, text: `${size(n.mem)} of ${size(n.maxmem)}` },
    { label: 'CPU', obj: { node: n.node }, value: (n.cpu ?? 0) * 100, max: 100, text: `${Math.round((n.cpu ?? 0) * 100)}%` },
  ]));
  const lines = (rrd: any[]) => [
    { label: 'CPU %', points: rrd.map((p) => (p.cpu == null ? null : p.cpu * 100)) },
    { label: 'Memory %', points: rrd.map((p) => (p.memtotal ? (p.memused / p.memtotal) * 100 : null)) },
  ];
  let order = $state([{ id: 'Allow the web page' }, { id: 'Allow SSH' }, { id: 'Block the rest' }]);
  const steps: Step[] = [
    { title: 'Back up the settings', state: 'done', time: '1 min' },
    { title: 'Node 1', state: 'now', text: '2 guests still to move', progress: 0.4, steps: [{ title: 'Move the guests away', state: 'now' }, { title: 'Install updates', state: 'wait' }, { title: 'Restart', state: 'wait' }] },
    { title: 'Node 2', state: 'bad', text: 'A guest could not move.', buttons: [{ label: 'Try again', run: () => show('Try again') }, { label: 'Skip', run: () => show('Skip') }] },
    { title: 'Node 3', state: 'wait' },
  ];
  const names = $derived(nl ? nl.map((n) => n.node!) : null);
  const lanes = $derived(nl && gl && nl.map((n) => ({
    name: n.node!, obj: { node: n.node }, note: `${gl.filter((g) => g.node === n.node).length}`,
    chips: gl.filter((g) => g.node === n.node).map((g) => ({ label: g.name ?? String(g.vmid), obj: { vmid: g.vmid }, tag: (g.type === 'qemu' ? 'VM' : 'CT') as 'VM' | 'CT', state: (g.status === 'running' ? '' : 'stopped') as '' | 'stopped', onClick: () => go(path(g)) })),
  })));
  // custom: a two-question "what if" has no home in the other types yet
  let failNode = $state('');
</script>

{#snippet more(g: Res)}<div class="more">What the row holds goes here: the rules of {g.name}, for example.</div>{/snippet}

<Page title="Tile gallery" advanced sub="Every tile type, on live data. Tile spacing, row density and corners come from the theme's tile tokens.">
  <NoticeTile title="notice" text="Notes, warnings and problems. This one is info; warn, bad and ok change the edge color." buttons={[{ label: 'Themes', run: () => go('appearance') }]} />
  <StatsTile title="stats" items={stats} />
  <NoticeTile kind="warn" width={300} title="notice (warn)" text="Third-party scripts run as root on the node." />
  <ListTile title="list" rows={gl} {cols} filters={[['Running', (g) => g.status === 'running'], ['VMs', (g) => g.type === 'qemu'], ['Containers', (g) => g.type === 'lxc']]}
    link={path} acts={(g) => ({ edit: () => show('Edit ' + g.name), del: () => show('Delete ' + g.name) })} empty={{ title: 'No guests yet', text: 'Create a VM or container to see it here.' }} />
  <ListTile title="list (cards view)" view="cards" rows={nl} cols={ncols} onRow={'node/{node}'} />
  <ListTile title="list (fixed order)" rows={order} cols={[{ label: 'Rule', get: (r) => r.id }]} fixed pick={false} move={(r, d) => { const l = [...order], i = l.indexOf(r); [l[i], l[i + d]] = [l[i + d], l[i]]; order = l; }} />
  <ListTile title="list (rows that open, headings)" rows={gl} cols={[cols[0], cols[2]]} open={more} group={(g) => ({ obj: { node: g.node } })} pick={false} />
  <FactsTile title="facts" {facts} pick onEdit={() => show('Edit cluster options')} />
  <MeterTile title="meter" bars={bars && [...bars, { label: 'before and after', value: 45, max: 100, after: 70 }]} />
  <BreakdownTile title="breakdown" items={st} fmt={size} />
  <ChartTile title="chart" load={async (range) => ({ series: lines(await get<any[]>(`/nodes/${shell}/rrddata?timeframe=${range}&cf=AVERAGE`)) })} max={100} fmt={(n) => Math.round(n) + '%'} />
  <ChartTile title="chart (bars)" bars={[3, 7, 5, 9, 4, 6].map((v, i) => ({ label: `${8 + i}:00`, values: [v, i % 3] }))} parts={[{ label: 'fine', color: 'var(--acc)' }, { label: 'refused', color: 'var(--warn)' }]} onPick={() => show('Pick a bar')} />
  <MatrixTile title="matrix" nodes rows={names} cols={names ?? []} summary="who can reach whom (example states)" before={[{ label: 'Version', get: () => '9.3' }]}
    cell={(r, c) => (r === c ? { text: '—', state: 'self' } : nl?.find((n) => n.node === c)?.status === 'online' ? (c > r ? { text: 'ok', state: 'ok' } : { text: 'slow', state: 'warn' }) : { text: 'down', state: 'no' })} />
  <TextTile title="text" text={'# Notes\nMarkdown:\n- headings, **bold**, lists\n- [links](https://pve.proxmox.com/wiki/Main_Page)'} onEdit={() => show('Edit notes')} />
  <TextTile title="text (fixed width)" mono text={'127.0.0.1 localhost\n192.0.2.11 node1'} file="hosts" />
  <LanesTile title="lanes" lanes={lanes} summary="guests by node" />
  <ChangesTile title="changes" items={[{ name: 'Memory', now: '2 GB', after: '4 GB', button: { label: 'Revert', run: () => show('Revert') } }]} diffs={[{ text: ' iface vmbr0\n-  mtu 1500\n+  mtu 9000' }]} buttons={[{ label: 'Discard', run: () => show('Discard') }, { label: 'Apply…', look: 'main', run: () => show('Apply') }]} />
  <DiagramTile title="diagram" heads={['Ports', 'Bridge']} links={[{ from: [{ name: 'eno1', sub: 'up' }, { name: 'eno2', sub: 'down' }], to: [{ name: 'vmbr0', sub: '192.0.2.11/24', note: '4 guests' }] }, { from: [{ name: 'eno3', sub: 'unused', faded: true }], to: [] }]} />
  <StepsTile title="steps" steps={steps} />
  <GuideTile title="guide" sub="One screen of a long job, with one main button." values={[{ label: 'Name', val: 'node3.lan' }, { label: 'Address', val: '192.0.2.13/24' }]} marks={[{ k: 'ok', text: 'Done', right: '12 seconds' }, { k: 'run', text: 'Under way', note: 'Says what it does' }, { k: 'wait', text: 'Still to come' }]}
    warn="What to watch out for." buttons={[{ label: 'Go on', run: () => show('Go on'), look: 'main' }, { label: 'Something else', run: () => show('Something else') }]} />
  <Beside><MarksTile title="marks" status={{ tone: 'warn', word: 'Yellow', head: 'A colour and words that sum it up', text: 'With the reasons below.' }} marks={[{ k: 'ok', text: 'This is fine' }, { k: 'warn', text: 'Look at this' }, { k: 'bad', text: 'This is wrong' }]} /></Beside>
  <LogTile title="log" errors range={24} ranges={[[1, 'Last hour'], [24, 'Last day']]} lines={['node1 corosync: link up', 'node1 pvestatd: storage nfs failed', 'node1 sshd: session opened'].map((t, n) => ({ n, t }))} />
  <!-- custom: a "what if" with a choice has no home in the other types -->
  <CustomTile title="custom" summary="escape hatch">
    <label>If this node fails <select bind:value={failNode}><option value="">pick a node</option>{#each nl ?? [] as n (n.node)}<option value={n.node}>{dotChar(statusOf(n))} {n.node}</option>{/each}</select></label>
    {#if failNode}<p>{gl?.filter((g) => g.node === failNode).length ?? 0} guests would need a new home.</p>{/if}
  </CustomTile>
  <ConsoleTile title="console" src={shell ? consoleUrl({ kind: 'shell', node: shell, label: shell }) : null} />
</Page>

<style>
  label { display: flex; flex-direction: column; gap: 6px; }
  select { height: 30px; background: var(--panel2); color: var(--text); border: 1px solid var(--line); border-radius: var(--r-sm); }
  p { color: var(--mute); }
  .more { color: var(--mute); }
</style>
