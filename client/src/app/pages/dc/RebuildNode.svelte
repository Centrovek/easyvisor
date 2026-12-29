<script lang="ts">
  // Rebuilding one node: three parts, one main button at a time, and the steps
  // go on by themselves. Which screen shows follows
  // from how far the cluster says it is; the work is in lib/rebuildrun.svelte.ts.
  import { untrack } from 'svelte';
  import { Beside, GuideTile, MarksTile, NoticeTile, Page, PartsBar, StepsTile } from '../../tiles';
  import type { Btn, Cell, Mark, Offer } from '../../tiles';
  import Modal from '../../Modal.svelte';
  import Secret from '../../Secret.svelte';
  import MoreMenu from '../../MoreMenu.svelte';
  import { Marks } from '../../tiles';
  import RebuildMore from './RebuildMore.svelte';
  import { currentTicket } from '../../../lib/api';
  import { onOtherNodes } from '../../../lib/othernodes';
  import { live } from '../../../lib/guest.svelte';
  import { guests, nodes } from '../../../lib/cluster.svelte';
  import { ask } from '../../../lib/confirm.svelte';
  import { openForm } from '../../../lib/form.svelte';
  import { size } from '../../../lib/format';
  import { locale } from '../../../lib/lang';
  import { tagged } from '../../../lib/naming';
  import Named from '../../Named.svelte';
  import { plain } from '../../../lib/rights';
  import * as R from '../../../lib/rebuild.svelte';
  import * as run from '../../../lib/rebuildrun.svelte';
  import { and, disksNeeded, healthOf, leftOver, needsDisk, others, planMarks, screenOf, sightOf, sightWithout, statusOf, stepMarks, type Choice, type Extra } from '../../../lib/rebuildplan';
  import { BY_HAND, UPDATE_COMMAND, addressBad, inCluster, isOn, monitorOut, noneToSpare, problemsLeft, savedGroups, stays, type Facts, type SavedAll } from '../../../lib/rebuildrules';
  import { checkAndStart, follow, roll, seenRun, steer } from '../../../lib/rolling.svelte';
  import { inOrder, isActive, isOver, pauseBad, pauseOf, rollSteps } from '../../../lib/rollrules';
  import { go } from '../../router.svelte';

  let { node }: { node: string } = $props();
  let seen = $state<R.Seen | null>(null);
  let all = $state<SavedAll | null>(null);
  let bad = $state('');
  let asked = $state(false);
  let f = $state<Facts | null>(null);
  const no = R.mayDo();

  let turn = 0, shown = 0;
  // when the shown facts were asked for. Without an answer for a while they are old, and never green
  let asOf = $state(0), clock = $state(Date.now());
  $effect(() => { const t = setInterval(() => (clock = Date.now()), 3000); return () => clearInterval(t); });
  const fresh = $derived(clock - asOf < 40000);
  async function load(install = false): Promise<void> {
    const mine = ++turn, from = Date.now();
    if (!currentTicket()) return;
    const l = await R.look(node, 'rebuild', install);
    if (!l) { asOf = 0; return; }
    if (nodes().length) asked = true;
    if (mine < shown) return install ? load() : undefined;
    shown = mine;
    ({ seen, all, bad } = l);
    if (l.facts) { f = l.facts; asOf = from; clock = Date.now(); }
  }
  const known = $derived(nodes().length > 0);
  $effect(() => { node; if (known) return live(load); });

  // why it stopped can come from the agent, or from another browser: its node names become tags too
  const p = $derived.by(() => { const x = f ? run.planNow(f) : {}; if (x.stop?.why) tagged(x.stop.why); return x; });
  const mine = $derived(run.runner.busy && run.runner.node === node);
  const say = $derived(mine ? run.runner.say : '');
  const away = $derived(run.elsewhere(p));
  // the same browser goes on where it was, also after the page was closed
  $effect(() => { if (f?.run?.plan?.on && f.run.plan.by === run.me() && !run.runner.busy && !no) untrack(() => void run.drive(node)); });

  const screen = $derived(f ? screenOf(f) : null);
  const part = $derived(!screen || ['begin', 'hand', 'taking'].includes(screen) ? 0 : screen === 'install' ? 1 : screen === 'done' ? 3 : 2);
  const rest = $derived(f ? others(f) : []);
  const clean = $derived(f?.run ? !!f.run.clean : !!run.drafts[node]?.clean);
  const now = $derived(f ? statusOf(sightOf(f, fresh)) : null);
  const at = (t: number) => { const d = new Date(t * 1000), same = d.toDateString() === new Date().toDateString(); return same ? `today at ${d.toLocaleTimeString(locale, { timeStyle: 'short' })}` : d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }); };

  // ---- before it goes: the check
  let extra = $state<Extra | null>(null);
  let working = $state('');
  let checkBad = $state('');
  let anyway = $state(false);
  let more = $state(false), temp = $state(false);
  let ceph = $state<Awaited<ReturnType<typeof run.disksOnCeph>> | null>(null), beside = $state<string[]>([]);
  async function check() {
    checkBad = '';
    try {
      const r = await run.checkCluster(node, clean, (t) => (working = t), run.drafts[node]?.plan ?? {});
      if (r.f.ceph) { const [d, s] = await Promise.all([run.disksOnCeph(), run.storesBeside(r.f)]); ceph = d; beside = s; }
      // these are newer than whatever a look that began earlier still brings
      shown = ++turn; f = r.f; asOf = clock = Date.now();
      extra = r.x;
      await load();
    } catch (e) { checkBad = plain(e); }
    working = '';
  }
  const health = $derived(f && extra ? healthOf(f, p, extra) : null);
  const later = $derived(f ? statusOf(sightWithout(f, p, fresh, extra?.check?.only)) : null);
  const offers = $derived.by((): Offer[] => {
    if (!f || !health || later?.tone === 'ok') return [];
    const l: Offer[] = [], moved = p.disks?.length ?? 0, sum = (d: { size?: number }[]) => size(d.reduce((a, x) => a + (x.size ?? 0), 0));
    const helps = f.ceph && f.ha.length ? 'The cluster, HA and, with a monitor on it, Ceph then go on when one more node goes off' : f.ceph ? 'The cluster and, with a monitor on it, Ceph then go on when one more node goes off' : 'The cluster then goes on when one more node goes off';
    l.push({ title: 'Add a temporary Proxmox node', text: `Install Proxmox on a spare device and add it to the cluster until ${node} is back. ${helps}`, button: { label: 'Show how…', run: () => (temp = true) } });
    // an extra vote only helps an even number of nodes
    if (!f.qdevice && rest.length % 2 === 0) l.push(p.vote
      ? { title: `${p.vote.address} votes while ${node} is away`, text: `Easyvisor connects it once ${node} is out`, button: { label: "Don't use it", run: () => void run.change(f!, { vote: null }) } }
      : { title: 'Let a Linux computer vote instead', text: `Without installing Proxmox: it only runs the small program corosync-qnetd (a QDevice) and has to stay on. Easyvisor connects it once ${node} is out. Helps the cluster and HA, not Ceph`, button: { label: 'Set up…', run: () => run.voteForm(f!) } });
    if (ceph?.length && beside.length) l.push(moved
      ? { title: "Guests' disks are moved off of Ceph first", text: `${moved === 1 ? '1 disk' : `${moved} disks`}, ${sum(p.disks!)}, to ${and([...new Set(p.disks!.map((d) => d.to))])}`, button: { label: 'Change…', run: () => run.offCeph(f!, ceph!, beside) } }
      : { title: "Move guests' disks off of Ceph", text: `${ceph.length === 1 ? '1 disk' : `${ceph.length} disks`}, ${sum(ceph)}, to ${beside.length === 1 ? `the storage ${beside[0]}` : 'another storage'}. Those guests don't need Ceph then`, button: { label: 'Choose…', run: () => run.offCeph(f!, ceph!, beside) } });
    if (f.ha.length && !f.haOff) l.push(p.ha
      ? { title: `HA is turned off while ${node} is away`, text: 'It is turned on again when the node is back', button: { label: 'Leave it on', run: () => void run.setHa(f!, false) } }
      : { title: 'Turn HA off', text: "Nodes don't restart by themselves when the majority is lost, but guests don't move by themselves either", button: { label: 'Turn off…', run: () => void run.setHa(f!, true) } });
    return l;
  });
  const updating = $derived(isActive(roll.status));
  const old = $derived(!!health?.old.length && !anyway);
  const steps = $derived(updating && roll.status ? rollSteps(roll.status, { again: (n) => void steer('again', n), skip: () => go('updates'), log: () => go('updates'), no: '' }, guests()) : null);
  // a rolling upgrade goes on without this page, so it shows whichever way it was started
  $effect(() => {
    if (!known || no || part !== 0) return;
    let stop: (() => void) | null = null, gone = false;
    const online = () => nodes().filter((n) => n.status === 'online').map((n) => n.node!);
    watch = () => { stop?.(); stop = follow(online); };
    void seenRun().then((yes) => { if (yes && !gone) watch(); });
    return () => { gone = true; stop?.(); };
  });
  let watch: () => void = () => {};
  let was = false;
  $effect(() => { const over = was && !updating && isOver(roll.status); was = updating; if (over && extra) untrack(() => void check()); });
  function update() {
    const ns = inOrder(rest, seen?.here);
    openForm({
      title: `Update ${and(rest)}`, ok: 'Check and start', long: true,
      intro: 'One node at a time: its guests move away, the updates are installed, it restarts if they need it, and the guests come back. You are asked once more before anything changes.',
      fields: [
        { k: 'pause', label: 'Pause between nodes', unit: 'min', def: '10', check: pauseBad, help: 'After a node is back. 0 for no pause. Leave it empty to wait until you press Go on' },
        { k: 'others', label: "Guests that HA doesn't manage", type: 'select', def: 'move', options: [['move', 'Move them away and back'], ['stay', 'Leave them on the node']], help: 'Guests that stay shut down when their node restarts, and start again after' },
      ],
      submit: (v, ctx) => checkAndStart(ns, { pause: pauseOf(v.pause), restart: true, strict: true, others: v.others as 'move' | 'stay' }, ctx.say),
      done: () => watch(),
    });
  }

  // ---- bringing it back
  let address = $state('');
  let password = $state('');
  let net = $state(true);
  let joinBad = $state('');
  $effect(() => { const a = f?.run?.ip ?? f?.saved?.ip; if (a) untrack(() => { address ||= a; }); });
  async function back() {
    joinBad = addressBad(address) || (password ? '' : 'Enter the root password.');
    if (joinBad) return;
    try { if (await run.bringBack(f!, { address, password, net: net && !!f!.saved?.files.network?.length && !clean }, (t) => (working = t))) password = ''; } catch (e) { joinBad = plain(e); }
    working = '';
  }
  function whatBack() {
    const g = savedGroups(f!.saved!), leave = p.leave ?? [];
    openForm({ title: 'What comes back?', ok: 'Use this', intro: 'What you leave out stays saved.',
      fields: [{ k: 'on', label: 'Settings', type: 'multi', wide: true, options: g.map((x) => [x.key, `${x.label}: ${x.note}`]), def: g.filter((x) => !leave.includes(x.key)).map((x) => x.key).join(',') }],
      submit: async (v) => { await run.keep(f!, { leave: g.map((x) => x.key).filter((k) => !v.on.split(',').includes(k)) }); }, done: () => void load() });
  }
  // the disks, only while someone has to choose one
  let disks = $state<Choice[] | null>(null);
  const choosing = $derived(screen === 'question');
  $effect(() => { if (choosing) untrack(() => { disks = null; run.diskChoices(f!).then((l) => (disks = l), () => (disks = [])); }); });
  const used = $derived(disks?.filter((d) => !d.no) ?? []);
  const first = $derived(used.find((d) => !d.kept && f?.saved?.disks.some((w) => w.name === d.name && !w.system)) ?? used.find((d) => !d.kept));

  // ---- the end
  const extraNodes = $derived(f && p.nodes?.length ? f.members.map((m) => m.name).filter((n) => n !== node && !p.nodes!.includes(n)) : []);
  const wrong = $derived(f ? [...problemsLeft(f), ...leftOver(f, p)] : []);
  const doneMarks = $derived.by((): Mark[] => {
    if (!f) return [];
    const l = stepMarks(f, p, 'back');
    const c = f.ceph;
    if (c?.moving) l.push({ k: 'run', text: 'Ceph is filling the new disk', note: `${c.moving} placement groups to go. This goes on by itself` });
    else if (c?.short) l.push({ k: 'warn', text: 'Ceph has fewer copies than it should', note: 'See its page for why' });
    for (const t of wrong) l.push({ k: 'warn', text: tagged(t) });
    if (extraNodes.length) l.push({ k: 'warn', text: `${and(extraNodes)} ${extraNodes.length === 1 ? 'was' : 'were'} added meanwhile`, note: 'If that was only for the rebuild, remove it for good now' });
    return l;
  });
  const netWaits = $derived(!!f?.run?.after?.includes('network') && !p.leave?.includes('network'));
  async function close() { if (f && (await R.finish(f))) go('rebuild'); }
  async function stop() {
    const in_ = inCluster(f!);
    if (!(await ask({ level: 'quick', title: `Stop rebuilding ${node}?`, ok: 'Stop', body: in_ ? 'Nothing is undone. What was saved stays, and you can start again.' : `${node} stays out of the cluster. What was saved stays, and Ceph no longer waits for its disks.`,
      facts: [...(p.did?.ha && !p.did.arm ? [{ k: 'w' as const, t: 'HA stays off. Turn it on again on the HA page' }] : []), ...(p.vote?.set ? [{ k: 'w' as const, t: `${p.vote.address} keeps its vote. Remove it on the Cluster setup page` }] : []), ...(p.disks?.some((d) => d.at === 'to') ? [{ k: 'w' as const, t: "Guests' disks that were moved off of Ceph stay where they are" }] : [])] }))) return;
    if (await R.finish(f!)) { extra = null; go('rebuild'); }
  }
  const saved = () => ask({ level: 'block', title: `What was saved of ${node}`, body: f?.saved ? `Saved ${at(f.saved.at)}.` : 'Nothing was saved yet.', facts: f?.saved ? savedGroups(f.saved).map((g) => ({ t: `${g.label}: ${g.note}` })) : [] });
  const menu = $derived([
    ...(f?.run ? [{ label: 'Stop rebuilding…', run: () => void stop(), no: no || (mine ? 'Pause it first.' : '') }] : []),
    { label: 'What was saved', run: () => void saved() },
    ...(screen === 'begin' ? [{ label: 'Add more to save…', run: () => (more = true), no }, { label: 'Change what happens…', run: () => run.changeWhat(f!), no }] : []),
    { label: 'Show every step', run: () => go(`rebuild/${node}/steps`) },
  ]);

  // ---- when it stands still
  const halt = $derived(p.stop && !p.on ? p.stop : null);
  const fixes = $derived.by((): (Btn | false)[] => {
    if (!f) return [];
    const again: Btn = { label: 'Try again', run: () => void run.goOn(f!), no, look: 'main' };
    if (away) return [{ label: 'Go on here…', run: () => void run.takeOverHere(f!), no, look: 'box' }];
    if (p.on) return [{ label: run.runner.pause ? "Don't pause" : 'Pause after this', run: () => void run.pauseIt(f!), no, look: 'box' }];
    if (!halt) return [{ label: 'Go on', run: () => void run.goOn(f!), no, look: 'main' }];
    const skip = (label: string, k: NonNullable<typeof halt>['step']): Btn => ({ label, run: () => void run.goOn(f!, { skip: [...(p.skip ?? []), k] }), no });
    switch (halt.step) {
      case 'save': return [again, { label: 'Add more to save…', run: () => (more = true), no }];
      case 'guests': return [again, { label: 'Move them yourself…', run: () => R.moveAway(f!), no }];
      case 'vote': return halt.ask === 'password' ? [{ label: 'Enter the password…', run: () => run.voteForm(f!, { address: p.vote!.address }), no, look: 'main' }, skip('Go on without it', 'vote')] : [{ ...again, run: () => run.voteForm(f!, { address: p.vote!.address }) }, skip('Go on without it', 'vote')];
      case 'health': return [again, { label: "Open Ceph's page", run: () => go('ceph') }];
      case 'update': return [again, { label: 'Open its repositories', run: () => go(`node/${node}/repos`) }, { label: 'Go on without updating…', run: () => void leaveOld(), no, look: 'bad' }];
      case 'settings': return [again, skip('Go on without them', 'settings')];
      case 'disk': return [again, { label: 'Go on without a disk…', run: () => void run.withoutDisk(f!), no, look: needsDisk(f) ? 'bad' : undefined }];
      case 'undisks': return [again, skip('Leave them where they are', 'undisks')];
      case 'back': return [again, skip('Leave them where they are', 'back')];
      default: return [again];
    }
  });
  const leaveOld = () => R.noUpdate(f!).then(() => load()).then(() => { if (f?.run?.done.noupdate) void run.goOn(f); });
  const updateFixes = $derived.by((): (Btn | false)[] => [
    { label: 'It is updated', run: () => void run.goOn(f!), no, look: 'main' },
    { label: 'Open its shell', run: () => void R.updateShell(node), no, look: 'box' },
    { label: 'Open its repositories', run: () => go(`node/${node}/repos`) },
    { label: 'Go on without updating…', run: () => void leaveOld(), no, look: 'bad' }]);
  const taking = $derived(p.on ? `Taking ${node} out` : halt ? `${node} isn't out yet` : `Paused while taking ${node} out`);
  const bringing = $derived(p.on ? (p.step === 'update' && !BY_HAND ? `Updating ${node}` : `Bringing ${node} back`) : halt ? `Bringing ${node} back stopped` : `Paused while bringing ${node} back`);
  const calm = $derived(away ? 'Another browser works through this. Here you can watch it.' : p.on ? 'There is nothing to press. Keep Easyvisor open in this browser, on any page. If you close it, this goes on when you come back.' : halt ? 'It stopped because something isn\'t as expected. Nothing after this step has begun.' : 'Nothing is running now.');

  const groups = $derived.by((): { key?: string; label: string }[] => {
    if (clean || !f) return [];
    if (f.saved) return savedGroups(f.saved).filter((g) => g.key !== 'big' && !(part && p.leave?.includes(g.key)));
    return [{ label: 'Hosts, DNS and time zone' }, { label: 'Package sources and packages' }, { label: 'Linux users' }, { label: 'Schedules, services, your own files' }, { label: 'Pools and mounts' }, { key: 'network', label: 'Network' }];
  });
  const own = $derived([...(p.extra ?? f?.saved?.extra ?? []).map((x) => ({ x, note: 'With the settings' })), ...(p.big ?? f?.saved?.big ?? []).map((b) => ({ x: b.path, note: `On ${b.store}${b.node ? ` of ${b.node}` : ''}` }))]);
  const setMarks = (k: Mark['k']): Mark[] => [...groups.map((g): Mark => ({ k: k === 'ok' && g.key === 'network' && netWaits ? 'warn' : k, text: g.label, right: k === 'ok' && g.key === 'network' && netWaits ? 'press Apply' : undefined })), ...own.map((o): Mark => ({ k, text: o.x, note: o.note }))];
  const elseLinks = $derived(seen ? onOtherNodes(rest.filter((n) => seen!.ips[n] && f?.members.find((m) => m.name === n)?.online).map((name) => ({ name, ip: seen!.ips[name] })), `/rebuild/${node}`) : []);
  const install = $derived.by(() => {
    if (!f) return [];
    const s = f.saved, i = s?.install, ip = f.run?.ip ?? s?.ip, v = f.members.length && s?.pve ? s.pve.split('.').slice(0, 2).join('.') : '';
    return [['Name', i?.domain ? `${node}.${i.domain}` : node], ['Address', ip ? (i?.prefix ? `${ip}/${i.prefix}` : ip) : ''], ['Gateway', i?.gateway ?? ''], ['DNS server', i?.dns ?? ''], ['Proxmox VE', v],
      // its settings put the other networks back, but not when nothing comes back
      ...(clean || !s?.files.network?.length ? Object.values(f.run?.links ?? {}).filter((x) => x && x !== ip).map((x) => ['Second cluster address', x]) : [])].filter(([, x]) => x).map(([label, val]) => ({ label, val }));
  });
  const need = $derived(f ? disksNeeded(f, seen?.name ?? '') : null);
</script>

{#snippet head()}{#if f}<MoreMenu label="More" items={menu} />{/if}{/snippet}
{#snippet bar()}<PartsBar parts={['Take it out', 'Install Proxmox', 'Bring it back']} at={part} />{/snippet}

<Page title={['Rebuild', { obj: { node } }]} crumb={[['Remove or rebuild nodes', 'rebuild']]} {head} {bar}>
  {#if no}<NoticeTile kind="warn" title="You can only look" text={no} />
  {:else if bad}<NoticeTile kind="warn" title="Easyvisor's agent doesn't answer" text={bad} buttons={[{ label: 'Try again', run: () => void load(true) }]} />
  {:else if asked && !all && f && !(screen === 'begin' && inCluster(f))}<NoticeTile title="This needs Easyvisor's agent" text="The other nodes know how far this is, but only the agent can read it." buttons={[{ label: 'Start the agent…', run: () => void load(true), look: 'main' }]} />{/if}
  {#if f && seen?.here === node && inCluster(f) && part === 0}<NoticeTile kind="warn" title={`This page comes from ${node}`} text={['It stops working when the node goes off. Go on from another node:', ...elseLinks]} />{/if}

  {#if !f}<GuideTile title="Reading the cluster…" />
  {:else if !f.run && !inCluster(f)}
    <GuideTile width="row" title={`${node} isn't in the cluster`} sub="Nothing is under way for it. To add it as a new node, use Cluster setup." buttons={[{ label: 'Open Cluster setup', run: () => go('cluster'), look: 'main' }]} />
  {:else if screen === 'hand' || (screen === 'begin' && !isOn(f))}
    <GuideTile title={`${node} is off`} sub="Nothing can be moved off of a node that is off, so its guests, its disks in Ceph and its place in the cluster are taken care of one by one. If it still starts, turn it on instead: then all of it goes by itself." buttons={[{ label: f.run ? 'Show the steps' : 'Begin…', run: () => (f!.run ? go(`rebuild/${node}/steps`) : R.begin(node, seen?.here, () => go(`rebuild/${node}/steps`))), no, look: 'main' }]} />
    <Beside><MarksTile title="Cluster status" status={now!} marks={now!.marks} /></Beside>

  {:else if screen === 'begin' && !extra}
    <GuideTile title={`Take ${node} out of the cluster`} sub="Two checks and one confirmation, then Easyvisor does all of this in order. It stops and asks if anything is not as expected."
      marks={planMarks(f, p)} warn={noneToSpare(f) ? `${and(rest)} ${rest.length === 2 ? 'both have' : rest.length === 1 ? 'has' : 'all have'} to stay on until ${node} is back. Have the installation medium ready, and the new machine if you replace this one.` : 'Have the installation medium ready, and the new machine if you replace this one.'}
      buttons={[{ label: working || 'Next: check the cluster', run: () => void check(), no: no || (seen?.here === node ? `This page comes from ${node}.` : ''), off: !!working, look: 'main' }, { label: 'Change what happens', run: () => run.changeWhat(f!), no, off: !!working }]} note={checkBad ? { text: checkBad, tone: 'bad' } : 'The check notes in the cluster that this rebuild has begun, and asks the nodes for their newest updates. Nothing is saved, moved or turned off before you confirm.'} />
    <Beside>
      <MarksTile title="Cluster status" status={now!} marks={now!.marks} />
      {#if clean}<MarksTile title="Nothing is saved" marks={[]} note={`Clean: none of the settings of ${node} come back. Everything on its system disk is erased.`} />
      {:else}<MarksTile title="This is saved" marks={setMarks('wait')} below={{ label: 'Add more to save…', run: () => (more = true), no }} note={`Settings are kept on ${and(rest)}. Anything else on the system disk is erased.`} />{/if}
    </Beside>

  {:else if screen === 'begin' && (updating || old)}
    <GuideTile title={updating ? 'Updating the other nodes' : 'Update the other nodes first'} sub={`${node} comes back with the latest versions, so ${and(rest)} ${rest.length === 1 ? 'needs' : 'need'} them too. A node with a newer version can have trouble in an older cluster.`}
      marks={updating ? [] : [...health!.old.map((t): Mark => ({ k: 'warn', text: t })), ...(health!.marks.filter((m) => m.text.includes("Easyvisor's agent")).concat(rest.every((n) => extra!.agents[n] === extra!.want) ? [{ k: 'ok', text: `Easyvisor agent ${extra!.want} on every node` }] : []))]}
      buttons={updating ? [{ label: 'Open the Updates page', run: () => go('updates'), look: 'box' }] : [{ label: `Update ${and(rest)}…`, run: update, no, look: 'main' }, { label: 'Go on without updating', run: () => (anyway = true) }, { label: working || 'Check again', run: () => void check(), off: !!working }]}
      note={updating ? 'The health check comes next, by itself.' : 'Easyvisor updates one node at a time, moves its guests away first and restarts it if needed. Allow about 10 minutes for each node, plus the pause between them. Then it goes on with the health check.'} />
    <Beside><MarksTile title="Cluster status" status={now!} marks={now!.marks} /></Beside>
    {#if steps}<StepsTile title="Rolling upgrade" width="row" {steps} />{/if}

  {:else if screen === 'begin' && health}
    <GuideTile title={`Is the cluster ready to lose ${node}?`} sub={`Checked just now, and once more right before the shutdown. When something is red, ${node} can't be taken out until it is solved.`} marks={health.marks}
      offers={{ title: 'Lower the risk, if you like', list: offers, note: `Easyvisor undoes these when ${node} comes back. It asks before it removes the temporary node.` }}
      buttons={[{ label: `Take ${node} out…`, run: () => void run.takeOut(f!, extra!), no: no || (!fresh ? "The cluster doesn't answer now." : health.red.length ? `${health.red[0]}. Solve that first.` : ''), off: !!working, look: 'main' }, { label: working || 'Check again', run: () => void check(), off: !!working }, { label: 'Back', run: () => { extra = null; anyway = false; } }]} note={checkBad ? { text: checkBad, tone: 'bad' } : undefined} />
    <Beside><MarksTile title="While it is away" status={later!} marks={later!.marks} /></Beside>

  {:else if screen === 'taking'}
    <GuideTile title={taking} sub={calm} marks={stepMarks(f, p, 'take', say)} buttons={fixes} note={away ? 'Only go on here if the other browser was closed.' : run.runner.pause && mine ? 'It pauses when this step is done.' : undefined} />
    <Beside><MarksTile title="Cluster status" status={now!} marks={now!.marks} /></Beside>

  {:else if screen === 'install'}
    <GuideTile title="Install Proxmox" sub={`The same machine or another one can become ${node}.`} values={install}
      parts={need ? { title: 'Disks needed', list: need.list, note: [...(need.note ? ['Min: the smallest size that restores redundancy. Max: space above it has no redundancy unless more disks are added.'] : []), need.list.some((d) => d.keep) ? "Install Proxmox on the system disk only. Don't choose the disks to keep in the installer." : 'Install Proxmox on the system disk, and leave the other disks empty in the installer.'] } : undefined}
      warn={`Don't start the old system again. With a new machine, leave the old one off, because both would be ${node}.${f.saved?.subscribed ? ' Its subscription key has to be released in the Proxmox shop before it works on the new installation.' : ''}`}
      buttons={[{ label: 'It is installed', run: () => void run.change(f!, { installed: 1, stop: null }), no, look: 'main' }]} />
    <Beside><MarksTile title="Cluster status" status={now!} marks={now!.marks} /></Beside>

  {:else if screen === 'join'}
    <GuideTile title={`Bring ${node} back`} sub="Enter the root password you chose, for the same machine or the new one. You see its key first. The rest runs by itself, except for its updates, which you install in its shell."
      marks={stepMarks(f, { ...p, stop: null, on: 0 }, 'back')} buttons={[{ label: working || 'Bring it back…', run: () => void back(), no, off: !!working, look: 'main' }, !!f.saved && !clean && { label: 'Change what comes back', run: whatBack, no }, { label: 'Back', run: () => void run.change(f!, { installed: 0, stop: null }), no }]}>
      <form class="fields" onsubmit={(e) => { e.preventDefault(); void back(); }}>
        <label>Its address<input type="text" bind:value={address} autocomplete="off" /></label>
        <label>New root password<input type="password" bind:value={password} autocomplete="off" /></label>
        {#if !clean && f.saved?.files.network?.length}<label class="tick"><input type="checkbox" bind:checked={net} />Put its network settings back first, if the cluster needs them</label>{/if}
        <button type="submit" hidden>Bring it back</button>
        {#if joinBad || p.stop}<p class="bad" role="alert"><Named text={tagged(joinBad || p.stop?.why || '')} /></p>{/if}
      </form>
    </GuideTile>
    <Beside>
      {#if f.saved && !clean}<MarksTile title="The same settings come back" marks={setMarks('wait')} note={`Saved ${at(f.saved.at)}. Network settings wait until you press Apply. On a new machine, check its network cards there first.`} />{/if}
      <MarksTile title="Cluster status" status={now!} marks={now!.marks} />
    </Beside>

  {:else if screen === 'question'}
    <GuideTile title="Which disk is for Ceph?" sub={!disks ? 'Reading its disks…' : !first ? `${node} has no disk to spare for Ceph. Attach one, then try again. Everything before this is done.` : first.holds ? `${first.name} still has data on it, so Easyvisor doesn't erase it without asking. Everything before this is done.` : `${node} has more than one disk that could be meant. Everything before this is done.`}
      buttons={[first && { label: first.holds ? `Erase ${first.name} and use it…` : `Use ${first.name}`, run: () => void run.eraseAndUse(f!, first), no, look: 'main' }, disks && !first && { label: 'Try again', run: () => void run.goOn(f!), no, look: 'main' }, used.some((d) => d !== first) && { label: 'Pick another disk', run: () => run.pickDisk(f!, disks!), no }, { label: 'Go on without a disk…', run: () => void run.withoutDisk(f!), no, look: needsDisk(f) ? 'bad' : undefined }]}
      note={f.ceph?.short ? `Without this disk Ceph stays at ${sightOf(f).ceph!.have} of ${sightOf(f).ceph!.copies} copies.` : undefined}>
      {#if first}<div class="disk"><strong>{[first.name, size(first.size), first.model].filter(Boolean).join(', ')}</strong><span>{first.holds || 'It is empty.'}</span></div>{/if}
    </GuideTile>
    <Beside><MarksTile title="Bringing it back" marks={stepMarks(f, p, 'back')} /><MarksTile title="Cluster status" status={now!} marks={now!.marks} /></Beside>

  {:else if screen === 'updates'}
    <GuideTile title={`Update ${node}`} sub="It is in the cluster again. Run this command in its shell, and answer Yes when it asks. Easyvisor checks the result, restarts the node if needed, then goes on by itself." warn={p.stop?.why}
      buttons={updateFixes} note={'"Open its shell" types the command in for you. You only press Enter.'}>
      <div class="cmd"><Secret text={UPDATE_COMMAND} /></div>
    </GuideTile>
    <Beside><MarksTile title="Bringing it back" marks={stepMarks(f, p, 'back')} /><MarksTile title="Cluster status" status={now!} marks={now!.marks} /></Beside>

  {:else if screen === 'bringing'}
    <GuideTile title={bringing} sub={calm} marks={stepMarks(f, p, 'back', say)} buttons={fixes} note={away ? 'Only go on here if the other browser was closed.' : run.runner.pause && mine ? 'It pauses when this step is done.' : undefined} />
    <Beside><MarksTile title="Cluster status" status={now!} marks={now!.marks} />{#if f.saved && !clean}<MarksTile title={f.run?.done.settings ? 'The same settings are back' : 'The same settings come back'} marks={setMarks(f.run?.done.settings ? 'ok' : 'wait')} />{/if}</Beside>

  {:else if screen === 'done'}
    <GuideTile title={`${node} is back`} sub={wrong.length || extraNodes.length ? 'Most of it is as before. What is left for you is marked below.' : 'It has the same versions as the other nodes, and everything runs on it again.'} marks={doneMarks}
      buttons={[{ label: 'Close', run: () => void close(), no, look: 'main' }, netWaits && { label: 'Look at the network changes', run: () => go(`node/${node}/net`) }, monitorOut(f) && { label: 'Let Ceph count its monitor…', run: () => void R.countMonitor(f!), no }, !clean && { label: 'Save its settings again…', run: () => R.save(node, f!.saved), no }, ...extraNodes.map((n) => ({ label: `Remove ${n}…`, run: () => go(`rebuild/${n}/remove`), no }))]} />
    <Beside><MarksTile title="Cluster status" status={now!} marks={now!.marks} />{#if f.saved && !clean}<MarksTile title="The same settings are back" marks={setMarks('ok')} note={`The files they replaced are kept on ${node}.`} />{/if}</Beside>
  {/if}
</Page>

{#if more && f}<RebuildMore {f} onclose={() => (more = false)} />{/if}
{#if temp && f}
  <Modal title="Add a temporary node" sub="Lower the risk" onclose={() => (temp = false)}>
    <p class="d-mute">Any spare device that can run Proxmox and stays on. Not a guest of this cluster, because it would go off together with its node.</p>
    <Marks list={[
      { k: 'wait', text: `Install Proxmox VE${f.vers[rest[0]]?.pve ? ` ${f.vers[rest[0]].pve.split('.').slice(0, 2).join('.')}` : ''} on it`, note: 'With a name and address that no other node has' },
      { k: 'wait', text: 'Add it with "Add a node…"', note: 'On the page Cluster setup. All nodes have to be on for that' },
      ...(f.ceph ? [{ k: 'wait' as const, text: 'Give it a Ceph monitor, if you like', note: 'On its Ceph page. Then Ceph keeps its majority too. With a disk for Ceph it can also hold a copy of the data' }] : []),
      { k: 'wait', text: 'Come back here', note: 'The health check sees the new node by itself' }]} />
    <p class="d-mute"><Named text={`When ${node} is back, Easyvisor reminds you to remove the temporary node.`} /></p>
    {#snippet left()}<button type="button" class="btn g" onclick={() => (temp = false)}>Back</button>{/snippet}
    {#snippet actions()}<button type="button" class="btn" onclick={() => { temp = false; void run.change(f!, { nodes: p.nodes?.length ? p.nodes : f!.members.map((m) => m.name) }).then(() => go('cluster')); }}>Add a node…</button>{/snippet}
  </Modal>
{/if}

<style>
  .fields { display: flex; flex-wrap: wrap; gap: 14px; margin: 0; }
  .fields label { flex: 1 1 220px; display: flex; flex-direction: column; gap: 6px; color: var(--mute); font-size: 13px; }
  .fields input:not([type=checkbox]) { min-height: 42px; box-sizing: border-box; padding: 0 12px; background: var(--bg); border: 1px solid var(--line); border-radius: var(--r-sm); color: var(--text); font: inherit; font-size: 15px; }
  .fields .tick { flex: 1 1 100%; flex-direction: row; align-items: center; font-size: 14px; }
  .bad { flex: 1 1 100%; margin: 0; color: var(--bad-text); }
  .cmd { display: grid; gap: 8px; }
  .disk { display: flex; flex-direction: column; gap: 6px; padding: 14px 16px; background: var(--panel2); border-radius: var(--r); }
  .disk strong { font-weight: 600; }
  .disk span { color: var(--mute); }
</style>
