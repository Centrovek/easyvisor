<script lang="ts">
  // Container Repair: checks read from the API, and the fixes the API covers
  //: start with a debug log, the
  // last start log, and turning on nesting when systemd asks for it.
  // Unlocking and checking the filesystem only work on the node's command line:
  // the agent does them, or the person does (lib/unlock.ts, lib/fsck.ts).
  import { ListTile, Page, type Cell } from '../../tiles';
  import { need, unread } from '../../../lib/rights.svelte';
  import { kept as read, opt, write, waitTask, taskOk } from '../../../lib/api';
  import { guestOf, base, kv, live } from '../../../lib/guest.svelte';
  import { size, ago, pct } from '../../../lib/format';
  import { ask } from '../../../lib/confirm.svelte';
  import { unlockContainer } from '../../../lib/unlock';
  import { checkFilesystem } from '../../../lib/fsck';
  import { openTaskLog } from '../../../lib/logview.svelte';
  import { agents, endAgent } from '../../../lib/agent.svelte';

  let { vmid }: { vmid: string } = $props();
  const g = $derived(guestOf('ct', vmid));

  let cfg = $state<any>(null);
  let cur = $state<any>(null);
  let ifs = $state<any[]>([]);
  let tasks = $state<any[]>([]);
  let stor = $state<any[]>([]);
  let startLog = $state('');
  let busy = $state(false);

  async function load() {
    const gg = guestOf('ct', vmid);
    if (!gg) return;
    const B = base('ct', gg);
    const [c, s, i, t, st] = await Promise.all([read(B + '/config'), read(B + '/status/current'), read<any[]>(B + '/interfaces'), read<any[]>(`/nodes/${gg.node}/tasks?vmid=${gg.vmid}&limit=20`), read<any[]>(`/nodes/${gg.node}/storage`)]);
    cfg = c; cur = s; ifs = i ?? []; tasks = t ?? []; stor = st ?? [];
    const last = tasks.find((x) => x.type === 'vzstart' && x.endtime);
    startLog = last ? ((await opt<{ t: string }[]>(`/nodes/${gg.node}/tasks/${encodeURIComponent(last.upid)}/log?limit=200`)) ?? []).map((l) => l.t).join('\n') : '';
  }
  $effect(() => live(load));

  const run = $derived(cur?.status === 'running');
  const lastStart = $derived(tasks.find((t) => t.type === 'vzstart' && t.endtime));
  const lastCheck = $derived(tasks.find((t) => t.type === 'ctfsck'));
  const failedStart = $derived(tasks.find((t) => t.type === 'vzstart' && t.endtime && t.status && t.status !== 'OK' && !String(t.status).startsWith('WARNINGS')));
  const free = $derived(cur?.maxdisk ? 100 - pct(cur.disk, cur.maxdisk) : null);
  const mounts = $derived<Record<string, string>[]>(cfg ? [{ k: 'rootfs', ...kv(cfg.rootfs) }, ...Object.entries(cfg).filter(([k]) => /^mp\d+$/.test(k)).map(([k, v]) => ({ k, ...kv(v) }))] : []);
  const storeOf = (m: Record<string, string>) => String(m._ ?? '').split(':')[0];
  const kept = $derived(mounts.filter((m) => String(m._ ?? '').includes(':')));
  /** On storage the user may not see, so nothing can be said about it. */
  const hidden = $derived([...new Set(kept.map(storeOf))].filter((s) => !stor.some((x) => x.storage === s) && need('Datastore.Audit|Datastore.AllocateSpace', `/storage/${s}`)));
  const noStor = $derived(!!g && !stor.length && unread(`/nodes/${g.node}/storage`));
  const badMounts = $derived(noStor ? [] : kept.filter((m) => !hidden.includes(storeOf(m)) && !stor.find((s) => s.storage === storeOf(m))?.active));
  const ips = $derived(ifs.filter((x) => x.name !== 'lo').flatMap((x) => String(x.inet ?? '').split(/\s+/).filter(Boolean)));
  const wantsNesting = $derived(/enable nesting/i.test(startLog) && !/nesting=1/.test(String(cfg?.features ?? '')));

  async function showLog(upid: string, node: string) {
    const lines = (await opt<{ t: string }[]>(`/nodes/${node}/tasks/${encodeURIComponent(upid)}/log?limit=5000`)) ?? [];
    ask({ level: 'block', title: 'Start log', pre: lines.map((l) => l.t).join('\n') || '(empty)' });
  }

  async function debugStart() {
    if (!g) return;
    busy = true;
    try {
      const upid = await write<string>('POST', base('ct', g) + '/status/start', { debug: 1 });
      await waitTask(g.node!, upid);
      await showLog(upid, g.node!);
    } catch (e) { ask({ level: 'block', title: 'Start failed', body: (e as Error).message }); }
    busy = false;
  }

  let unlocking = $state('');
  const agent = $derived(g ? agents[g.node!] : undefined);

  async function nesting() {
    if (!g || !cfg) return;
    const ok = await ask({ level: 'quick', title: `Turn on nesting for ${g.name}?`, ok: 'Turn on',
      body: 'Newer systemd versions inside the container expect it, and start with a warning without it. It takes effect at the next restart.',
      facts: [cfg.unprivileged ? { t: 'The container is unprivileged, which is the safe way to use nesting' } : { k: 'w', t: 'The container is privileged: nesting there gives it more access to the host' }] });
    if (!ok) return;
    const f = String(cfg.features ?? '').split(',').filter((x) => x && !/^nesting=/.test(x));
    f.push('nesting=1');
    try { await write('PUT', base('ct', g) + '/config', { features: f.join(',') }); }
    catch (e) { ask({ level: 'block', title: 'That failed', body: (e as Error).message }); }
  }

  const noShell = $derived(g ? need('Sys.Console', `/nodes/${g.node}`) : '');
  type Check = { id: string; name: Cell; more?: Cell; link?: Cell };
  const checks = $derived(([
    { id: 'lock', name: { dot: cfg?.lock ? 'b' : '', text: cfg?.lock ? `Locked (${cfg.lock})` : 'Not locked' }, more: { mono: `pct config ${vmid} | grep lock` } },
    { id: 'run', name: { dot: run ? '' : failedStart ? 'b' : 'w', text: run ? 'Running' : failedStart ? `Last start failed (${failedStart.status})` : 'Stopped' }, more: lastStart && `last start ${ago(lastStart.starttime)}` },
    wantsNesting && { id: 'nesting', name: { dot: 'w', text: 'Nesting is off, but systemd in this container wants it' }, link: { text: 'Turn on nesting…', run: nesting, no: need('VM.Allocate', `/vms/${vmid}`) } },
    lastCheck && { id: 'fsck', name: [{ dot: !lastCheck.endtime ? 'u' : taskOk(lastCheck.status) ? '' : 'b', text: !lastCheck.endtime ? 'Filesystem check running' : taskOk(lastCheck.status) ? 'Last filesystem check went well' : 'Last filesystem check failed or left errors' }, !!lastCheck.endtime && { small: ago(lastCheck.endtime) }], link: { text: 'Log', run: () => g && openTaskLog({ ...lastCheck, node: g.node! }) } },
    run && free !== null && { id: 'disk', name: { dot: free < 10 ? 'b' : free < 20 ? 'w' : '', text: `Disk has free space (${free}%)` }, more: `${size(cur.disk)} of ${size(cur.maxdisk)}` },
    { id: 'storage', name: noStor ? { dot: 'o', text: "Couldn't check the storage for its mounts just now" } : { dot: badMounts.length ? 'b' : hidden.length ? 'o' : '', text: badMounts.length ? `Storage unreachable: ${badMounts.map(storeOf).join(', ')}` : hidden.length ? `Can't check ${hidden.join(', ')} with your rights` : 'Storage for all mounts reachable' }, more: mounts.map((m) => `${m.mp ?? '/'} on ${storeOf(m)}`).join(', ') },
    run && { id: 'net', name: g && !ips.length && unread(base('ct', g) + '/interfaces') ? { dot: 'o', text: "Couldn't check the network just now" } : { dot: ips.length ? '' : 'b', text: ips.length ? 'Network: has an IP' : 'Network: no IP address' }, more: ips.join(', ') },
    agent && g && { id: 'agent', name: ['Easyvisor agent running on', { obj: { node: g.node! } }], more: `as ${agent.user}, until you close this page or don't use it for ${Math.round(agent.idle / 60)} minutes`, link: { text: 'End agent', run: () => endAgent(g.node!) } },
  ] as (Check | false | null | undefined)[]).filter((c): c is Check => !!c));
</script>

<Page title="Repair" guest={{ kind: 'ct', vmid }} sub="What's wrong with this container? Checked just now." buttons={!cfg || !g ? [] : [
    { label: unlocking || 'Unlock…', run: () => unlockContainer(g, (t) => (unlocking = t)), no: noShell, off: !cfg.lock || !!unlocking },
    { label: 'Check filesystem (fsck)…', run: () => checkFilesystem(g), no: noShell, off: run || !!cfg.lock, title: run ? 'Shut the container down first' : cfg.lock ? 'Unlock the container first' : '' },
    run ? { label: 'Last start log', run: () => lastStart && showLog(lastStart.upid, g.node!), off: !lastStart, title: !lastStart && need('Sys.Audit', `/nodes/${g.node}`) ? 'You only see the logs of tasks you started' : '' }
      : { label: busy ? 'Starting…' : 'Start with debug log', run: debugStart, no: need('VM.PowerMgmt', `/vms/${vmid}`), off: busy }]}>
  <ListTile title="Checks" what="this guest's settings" path={g && base('ct', g) + '/config'} rows={cfg ? checks : null} key={(c) => c.id} sort="given" pick={false} summary="" cols={[
    { label: 'Check', get: (c) => c.name },
    { label: 'Details', get: (c) => c.more, mute: true, adv: true },
    { label: 'Do', get: (c) => c.link },
  ]} />
</Page>
