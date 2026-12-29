<script lang="ts">
  // Updates on every node, and the rolling upgrade: one node at a time, guests
  // moved away first.
  import { Page, ListTile, StepsTile, NoticeTile } from '../../tiles';
  import type { Btn, Cell, Col } from '../../tiles';
  import { denied, need } from '../../../lib/rights.svelte';
  import { opt, write, waitTask } from '../../../lib/api';
  import { onOtherNodes } from '../../../lib/othernodes';
  import { live } from '../../../lib/guest.svelte';
  import { guests, isOff, nodes } from '../../../lib/cluster.svelte';
  import { openConsole } from '../../../lib/consoles.svelte';
  import { canStartAgent } from '../../../lib/agent.svelte';
  import { ask } from '../../../lib/confirm.svelte';
  import { openForm } from '../../../lib/form.svelte';
  import { openTaskLog } from '../../../lib/logview.svelte';
  import { checkAndStart, follow, roll, seenRun, steer } from '../../../lib/rolling.svelte';
  import { atWork, inOrder, isActive, isOver, nextUp, pauseBad, pauseOf, rollSteps, type NodeRun } from '../../../lib/rollrules';

  type Row = { node: string; online: boolean; off: boolean; pk: any[] | null; ver: string };
  let rows = $state<Row[] | null>(null);
  let checking = $state(false);
  /** From /cluster/status: each node's address, and which one this page comes from. */
  let where = $state<{ name: string; ip?: string; local?: number }[]>([]);
  let stopFollow: (() => void) | null = null;

  async function load() {
    const ns = nodes();
    if (!ns.length) return;
    const [r, w] = await Promise.all([Promise.all(ns.map(async (n) => {
      const online = n.status === 'online';
      const [pk, v] = online ? await Promise.all([opt<any[]>(`/nodes/${n.node}/apt/update`), opt<any>(`/nodes/${n.node}/version`)]) : [null, null];
      return { node: n.node!, online, off: isOff(n), pk, ver: v?.version ?? '' };
    })), opt<any[]>('/cluster/status')]);
    rows = r;
    if (w) where = w.filter((x) => x.type === 'node');
  }
  $effect(() => live(load));

  const online = () => nodes().filter((n) => n.status === 'online').map((n) => n.node!);
  const watch = () => { stopFollow?.(); stopFollow = follow(online); };
  const known = $derived(nodes().length > 0);
  $effect(() => {
    if (!known) return;
    let gone = false;
    if (canStartAgent()) seenRun().then((yes) => { if (yes && !gone) watch(); });
    return () => { gone = true; stopFollow?.(); };
  });

  async function checkAll() {
    checking = true;
    await Promise.all((rows ?? []).filter((r) => r.online && !need('Sys.Modify', `/nodes/${r.node}`)).map(async (r) => { try { await waitTask(r.node, await write<string>('POST', `/nodes/${r.node}/apt/update`), 600); } catch {} }));
    checking = false;
    load();
  }
  const total = $derived((rows ?? []).reduce((a, r) => a + (r.pk?.length ?? 0), 0));
  const unseen = $derived((rows ?? []).filter((r) => r.online && denied(`/nodes/${r.node}/apt/update`)).length);
  /** Why no node can be checked by this user. */
  const no = $derived((rows ?? []).length && (rows ?? []).every((r) => need('Sys.Modify', `/nodes/${r.node}`)) ? 'You need Sys.Modify on a node.' : '');
  const noRoll = $derived(canStartAgent() ? '' : 'Only root@pam can do a rolling upgrade.');

  const cols: Col<Row>[] = [
    { label: 'Node', get: (r) => ({ obj: { node: r.node } }) },
    { label: 'Version', get: (r) => r.ver },
    { label: 'Packages', get: (r) => (r.off ? 'offline' : !r.online ? 'state unknown' : r.pk === null ? (denied(`/nodes/${r.node}/apt/update`) ? 'you may not see these' : null) : r.pk.length ? `${r.pk.length} to install` : 'up to date'), dot: (r) => (r.pk?.length ? 'w' : null), sort: (r) => r.pk?.length ?? -1 },
    { label: 'Kernel', get: (r) => ((r.pk ?? []).some((p) => /kernel/.test(p.Package)) ? 'new kernel, restart after' : '') },
    { label: 'By hand', get: (r): Cell => (r.online && r.pk?.length && !active && !need('Sys.Console', `/nodes/${r.node}`) ? { text: 'Upgrade in a shell', run: () => openConsole({ kind: 'shell', node: r.node }) } : '') },
  ];

  // ---- the run
  const taskOf = (n: NodeRun) => { const p = n.upid!.split(':'); return { upid: n.upid!, node: p[1], type: p[5], id: p[6], user: p[7], starttime: parseInt(p[4], 16) }; };
  const st = $derived(roll.status);
  const active = $derived(isActive(st));
  const steps = $derived(st?.plan ? rollSteps(st, { again: (n) => void steer('again', n), skip, log: (n: NodeRun) => openTaskLog(taskOf(n)), no: roll.lost ? 'No node answers right now.' : '' }, guests()) : null);
  const waiting = $derived(!!st && active && !atWork(st) && !!nextUp(st));
  const here = $derived(where.find((w) => w.local)?.name);
  const others = $derived(where.filter((w) => !w.local && w.ip));

  const runButtons = $derived.by((): (Btn | false)[] => {
    if (!st || !active) return [];
    const off = roll.lost, held = st.waits === 'pause' || st.waits === 'person' || st.waits === 'time';
    return [
      waiting && held ? { label: 'Go on', run: () => void steer('go'), off, look: 'main' } : false,
      !st.ask?.pause && !st.ask?.end && !!nextUp(st) && st.waits !== 'person' ? { label: atWork(st) ? 'Pause after this node' : 'Pause', run: () => void steer('pause'), off } : false,
      !waiting && !!st.ask?.pause && !st.ask?.end ? { label: "Don't pause", run: () => void steer('go'), off } : false,
      !st.ask?.end ? { label: 'End the upgrade…', run: end, off } : false,
    ];
  });
  const summary = $derived.by(() => {
    if (!st?.plan) return '';
    const n = (st.nodes ?? []).filter((x) => x.state === 'done').length;
    if (isOver(st)) return n === 1 ? '1 node done' : `${n} nodes done`;
    if (st.ask?.end) return 'Ends after this node';
    if (st.ask?.pause && !waiting) return 'Pauses after this node';
    return `${n} of ${st.plan.nodes.length} done`;
  });

  async function skip(n: string) {
    if (await ask({ level: 'quick', title: `Skip ${n}?`, ok: 'Skip', body: `The upgrade goes on with the next node. ${n} leaves maintenance mode, and its guests move back to it.`, facts: [{ k: 'w', t: `${n} may be left with only some of its updates installed` }] })) steer('skip', n);
  }
  async function end() {
    const w = st && atWork(st);
    if (await ask({ level: 'quick', title: 'End the rolling upgrade?', ok: 'End it',
      body: w?.state === 'running' ? `${w.node} finishes first, because stopping halfway could break it. The nodes after it are not upgraded.`
        : w ? `${w.node} leaves maintenance mode, and its guests move back to it. The nodes after it are not upgraded.` : 'The nodes that are left are not upgraded.' })) steer('end');
  }

  function start() {
    const can = (rows ?? []).filter((r) => r.online);
    const todo = can.filter((r) => r.pk?.length).map((r) => r.node);
    openForm({
      title: 'Rolling upgrade', ok: 'Check and start', long: true,
      intro: 'Upgrades one node at a time: moves its guests away, installs the updates, restarts it if needed, checks that it is healthy, and brings the guests back. You are asked once more before anything changes.',
      warn: can.length < (rows ?? []).length ? 'A node isn\'t online. The upgrade stops before it takes another one down.' : undefined,
      fields: [
        { k: 'nodes', label: 'Nodes', type: 'multi', req: true, cell: (n) => [{ obj: { node: n } }, n === here && '(this page comes from it, so it goes last)'], options: inOrder(can.map((r) => r.node), here).map((n) => [n, n === here ? `${n} (this page comes from it, so it goes last)` : n]), def: (todo.length ? todo : can.map((r) => r.node)).join(',') },
        { k: 'pause', label: 'Pause between nodes', unit: 'min', def: '10', check: pauseBad, help: 'After a node is back. 0 for no pause. Leave it empty to wait until you press Go on' },
        { k: 'others', label: "Guests that HA doesn't manage", type: 'select', def: 'move', options: [['move', 'Move them away and back'], ['stay', 'Leave them on the node']], help: 'Guests that stay, or that can only run on their node, shut down when it restarts and start again after' },
        { k: 'restart', label: 'Restart a node when its updates need it', type: 'check', def: '1', help: 'For a new kernel or a new Ceph version' },
        { k: 'strict', label: 'Stop if a health check fails', type: 'check', def: '1' },
      ],
      submit: async (v, ctx) => {
        await checkAndStart(inOrder(v.nodes.split(','), here), { pause: pauseOf(v.pause), restart: !!v.restart, strict: !!v.strict, others: v.others as 'move' | 'stay' }, ctx.say);
      },
      done: watch,
    });
  }
  const sub = $derived.by(() => {
    if (!rows) return '';
    return total ? (total === 1 ? '1 update waiting across the cluster.' : `${total} updates waiting across the cluster.`) : unseen === rows.length ? 'You may not see the updates of any node.' : unseen ? 'No updates waiting on the nodes you may see.' : 'Every node is up to date.';
  });
</script>

<Page title="Updates" {sub} buttons={[
  { label: checking ? 'Checking…' : 'Check all nodes', run: checkAll, no, off: checking || !rows },
  { label: 'Rolling upgrade…', run: start, no: noRoll || (active ? 'A rolling upgrade is running already.' : ''), off: !rows, look: 'main' }]}>
  {#if roll.on && roll.lost}
    <NoticeTile kind="warn" title="No node answers right now" text={[st && active ? 'The upgrade goes on without this page, which keeps trying. If the node it comes from restarts, open Easyvisor on another node:' : 'This page keeps trying to reach one.', ...onOtherNodes(others, '/updates')]} />
  {/if}
  {#if steps}<StepsTile title={active ? 'Rolling upgrade' : 'Last rolling upgrade'} {steps} {summary} buttons={runButtons} />{/if}
  <ListTile title="Nodes" {rows} {cols} key={(r) => r.node} />
</Page>
