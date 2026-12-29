<script lang="ts">
  // Remove a node for good, or rebuild one after installing its system again
  //. First a list of nodes, then one node's steps.
  import { FactsTile, ListTile, NoticeTile, Page, StepsTile } from '../../tiles';
  import type { Cell, Col } from '../../tiles';
  import { currentTicket } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { allGuests, nodes, type Res } from '../../../lib/cluster.svelte';
  import { onOtherNodes } from '../../../lib/othernodes';
  import { ago } from '../../../lib/format';
  import { locale } from '../../../lib/lang';
  import { ask } from '../../../lib/confirm.svelte';
  import { BY_HAND, inCluster, rebuildSteps, savedGroups, toBringBack, type Do, type Facts, type SavedAll } from '../../../lib/rebuildrules';
  import * as R from '../../../lib/rebuild.svelte';
  import { go } from '../../router.svelte';

  let { node, mode = 'rebuild' }: { node?: string; mode?: Facts['mode'] } = $props();
  let seen = $state<R.Seen | null>(null);
  let all = $state<SavedAll | null>(null);
  /** The agent was looked for; without an answer the page can't say what was saved. */
  let asked = $state(false);
  let agentBad = $state('');
  let f = $state<Facts | null>(null);
  let saving = $state('');
  const no = R.mayDo();
  const date = (t: number) => new Date(t * 1000).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });

  /** Loads can overlap; an older one that ends later must not put its picture back. */
  let turn = 0, shown = 0;
  async function load(install = false): Promise<void> {
    const mine = ++turn;
    if (!currentTicket()) return;
    const s = await R.readMembers();
    if (!s) return;
    let via: string | undefined;
    let a: SavedAll | null = null;
    agentBad = '';
    if (nodes().length) { try { ({ via, all: a } = await R.findSaved(node ?? '', s.here, install)); } catch (e) { agentBad = (e as Error).message; } asked = true; }
    // a node that was removed, or joined, some other way
    const run = node ? a?.runs[node] : undefined;
    if (a && run && via) {
      const member = s.members.some((m) => m.name === node), on = s.members.some((m) => m.name === node && m.online);
      try {
        if (!member && !run.done.removed) a.runs[node!] = await R.mark(via, node!, 'removed');
        else if (on && run.done.removed && !run.done.joined) a.runs[node!] = await R.mark(via, node!, 'joined');
      } catch { /* the next look does it */ }
    }
    const now = node ? await R.readFacts(node, mode, s, a) : null;
    if (mine < shown) return install ? load() : undefined;
    shown = mine;
    seen = s; all = a;
    if (now) f = now;
  }
  const known = $derived(nodes().length > 0);
  $effect(() => { node; mode; if (known) return live(load); });

  // ---- the list
  type Row = { name: string; on: boolean; member: boolean };
  const rows = $derived<Row[] | null>(seen && [
    ...seen.members.map((m) => ({ name: m.name, on: m.online, member: true })),
    ...[...new Set([...Object.keys(all?.runs ?? {}), ...Object.keys(all?.left ?? {})])].filter((n) => !seen!.members.some((m) => m.name === n)).map((name) => ({ name, on: false, member: false })),
  ]);
  const under = (r: Row) => all?.runs[r.name];
  const rebuild = (r: Row) => go(`rebuild/${r.name}`);
  const cols: Col<Row>[] = [
    { label: 'Node', get: (r) => [r.member ? { obj: { node: r.name } } : { text: r.name }, r.name === seen?.here && { chip: 'this page' }] },
    { label: 'In the cluster', get: (r) => (r.member ? (r.on ? 'yes' : { text: 'yes, but off', tone: 'warn' }) : { text: 'no', tone: 'warn' }) },
    { label: 'Settings saved', get: (r): Cell => [!!all && (all.saved[r.name] ? ago(all.saved[r.name].at) : { text: 'never', tone: 'warn' }), !!all && r.on && '·', r.on && { text: 'Save…', run: () => R.save(r.name, all?.saved[r.name]), no }], sort: (r) => all?.saved[r.name]?.at ?? 0 },
    { label: 'Under way', get: (r) => (under(r) ? (under(r)!.clean ? 'clean rebuild' : 'being rebuilt') : !r.member ? 'removed, not cleaned up' : '') },
    { label: 'What to do', get: (r): Cell => [
      { text: under(r) ? 'Go on rebuilding' : 'Rebuild…', run: () => rebuild(r), no: no || (!r.member && !under(r) ? 'It is out of the cluster.' : ''), title: 'Install its system again and get it back as it was' },
      !under(r) && '·', !under(r) && { text: r.member ? 'Remove for good' : 'Clean up', run: () => go(`rebuild/${r.name}/remove`), no },
    ] },
  ];
  async function saveAll() {
    const bad = await R.saveAll(all, (n) => (saving = n));
    await load();
    saving = '';
    if (bad.length) ask({ level: 'block', title: 'Not everything was saved', facts: bad.map((t) => ({ k: 'w', t })) });
  }

  // ---- one node
  const back = $derived(f ? toBringBack(f, allGuests().filter((g): g is Res & { vmid: number } => g.vmid != null)) : []);
  const away = $derived(!!node && seen?.here === node);
  const others = $derived(seen ? seen.members.filter((m) => m.name !== node && m.online && seen!.ips[m.name]).map((m) => m.name) : []);
  const acts: Do = {
    save: () => R.save(f!.node, f!.saved), move: () => R.moveAway(f!), take: () => R.takeOver(f!), services: () => void R.removeServices(f!), off: () => void R.shutDown(f!),
    remove: () => void R.remove(f!).then((ok) => (ok ? load() : undefined)), join: () => R.letJoin(f!, seen!.ips), put: () => R.putBack(f!), restart: () => void R.restart(f!), network: () => go(`node/${f!.node}/net`),
    ceph: () => R.setUpCeph(f!), leave: () => void R.leaveCeph(f!), absorb: () => void R.absorb(f!), undo: () => void R.undo(f!), short: () => void R.goShort(f!), osds: () => R.dropOwn(f!), add: () => void R.addDisk(f!), skip: () => void R.skipOsds(f!), drop: () => void R.dropOsds(f!), count: () => void R.countMonitor(f!), cephpage: () => go(`node/${f!.node}/ceph`),
    back: () => void R.bringBack(f!, back as Res[]), updates: () => go('updates'), look: () => void R.lookForUpdates(f!), update: () => (BY_HAND ? R.isUpdated(f!) : R.updateIt(f!)), shell: () => void R.updateShell(f!.node), noupdate: () => void R.noUpdate(f!), repos: () => go(`node/${f!.node}/repos`), finish: () => void R.finish(f!).then((ok) => ok && go('rebuild')), clean: () => void R.cleanUp(f!).then((ok) => ok && go('rebuild')),
  };
  const steps = $derived(f && f.node === node && f.mode === mode ? rebuildSteps(f, acts, { no, back: back.length, date }) : null);
  async function stop() {
    if (await ask({ level: 'quick', title: `Stop rebuilding ${node}?`, ok: 'Stop', body: inCluster(f!) ? 'Nothing is undone. What was saved stays, and you can start again.' : `${node} stays out of the cluster. What was saved stays, and Ceph no longer waits for its disks.` })) acts.finish();
  }
</script>

{#snippet agentNote()}
  {#if no}<NoticeTile kind="warn" title="You can only look" text={no} />
  {:else if agentBad}<NoticeTile kind="warn" title="Easyvisor's agent doesn't answer" text={agentBad} buttons={[{ label: 'Try again', run: () => void load(true) }]} />
  {:else if asked && !all && nodes().some((n) => n.status === 'online' && n.node !== node)}<NoticeTile title="This needs Easyvisor's agent" text="It saves a node's settings, lets a reinstalled node join again and puts the settings back. Taking a node out of the cluster works without it." buttons={[{ label: 'Start the agent…', run: () => void load(true), look: 'main' }]} />{/if}
{/snippet}

{#if !node}
  <Page title="Remove or rebuild nodes" sub="Take a node out of the cluster for good, or get it back as it was after installing its system again."
    buttons={[{ label: saving ? `Saving ${saving}…` : 'Save settings of all nodes', run: () => void saveAll(), no, off: !!saving || !rows, look: 'main' }]}>
    {@render agentNote()}
    <ListTile title="Nodes" {rows} {cols} key={(r) => r.name} pick={false} what="which nodes the cluster has" path="/cluster/status" empty={{ title: 'No nodes' }}
      foot={['Save the settings of every node now and then, also when you plan nothing. A node whose system disk fails can then be rebuilt too.']} />
  </Page>
{:else}
  <Page title={mode === 'remove' ? ['Remove', { obj: { node } }] : ['Rebuild', { obj: { node } }]} crumb={[['Remove or rebuild nodes', 'rebuild']]}
    sub={mode === 'remove' ? 'Takes the node out of the cluster for good.' : f?.run?.clean ? 'Clean: none of its old settings come back. It only joins the cluster again, and Ceph if you want. You can close this page and go on later, in any browser.' : 'For installing its system again, or replacing the machine under the same name. You can close this page and go on later, in any browser.'}
    buttons={[mode === 'rebuild' && { label: 'Back to the guide', run: () => go(`rebuild/${node}`) }, mode === 'rebuild' && !!f?.run && { label: 'Stop rebuilding…', run: () => void stop(), no }]}>
    {@render agentNote()}
    {#if away}<NoticeTile kind="warn" title={`This page comes from ${node}`} text={['It stops working when the node goes off. Go on from another node:', ...onOtherNodes(others.map((name) => ({ name, ip: seen!.ips[name] })), `/rebuild/${node}${mode === 'remove' ? '/remove' : '/steps'}`)]} />{/if}
    {#if mode === 'rebuild' && f && all && !f.run}<NoticeTile title="Nothing is under way for this node" buttons={[{ label: 'Start rebuilding it', run: () => R.begin(node, seen?.here, () => void load()), no, look: 'main' }]} />
    {:else}<StepsTile title="Steps" {steps} />{/if}
    {#if f?.saved && mode === 'rebuild' && !f.run?.clean}<FactsTile title="What was saved" facts={savedGroups(f.saved).map((g) => ({ label: g.label, val: g.note }))} />{/if}
  </Page>
{/if}
