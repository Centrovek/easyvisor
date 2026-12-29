<script lang="ts">
  // High availability: the manager, quorum, which node runs each protected
  // guest, and what would happen if one node failed.
  import { said } from '../../../lib/lang';
  import { FactsTile, LanesTile, ListTile, NoticeTile, Page, StatsTile, joined } from '../../tiles';
  import { denied, need, unread } from '../../../lib/rights.svelte';
  import { statusOf, dotChar } from '../../../lib/status';
  import { editHa, delHa, delHaRule } from '../../../lib/editors';
  import { addHa } from '../../../lib/creators';
  import { addHaRule, armHa, disarmHa, editHaRule, toggleHaRule, watchdogOnly } from '../../../lib/haforms';
  import { armed, armedText, crsText, FENCING, fencing, readPrio } from '../../../lib/ha';
  import { parts } from '../../../lib/clusteroptions';
  import { editMigration } from '../../../lib/clusteroptionforms';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { nodes, guests } from '../../../lib/cluster.svelte';

  let res = $state<any[] | null>(null);
  let st = $state<any[]>([]);
  let rules = $state<any[]>([]);
  let dc = $state<any>(null);
  let sim = $state('');
  let lost = $state(false);

  const sidOf = (g: any) => (g.type === 'qemu' ? 'vm:' : 'ct:') + g.vmid;
  const gOf = (sid: string) => guests().find((g) => sidOf(g) === sid);
  const mgr = $derived(st.find((s) => s.type === 'master'));
  const quorum = $derived(st.find((s) => s.type === 'quorum'));
  const arm = $derived(armed(st));
  const off = $derived(arm?.state === 'disarmed' || arm?.state === 'disarming');
  const fence = $derived(need('Sys.Audit', '/') ? null : fencing(dc));
  const lrm = $derived(st.filter((s) => s.type === 'lrm'));
  const prot = $derived((res ?? []).map((r) => ({ r, g: gOf(r.sid), s: st.find((x) => x.type === 'service' && x.sid === r.sid) })));
  const online = $derived(nodes().filter((n) => n.status === 'online'));

  // A rough simulation: guests on the failed node spread over the others,
  // fewest HA guests first, skipping a node whose RAM would pass 100%.
  const outcome = $derived.by(() => {
    if (!sim) return [];
    const room = Object.fromEntries(online.filter((n) => n.node !== sim).map((n) => [n.node!, { free: (n.maxmem ?? 0) - (n.mem ?? 0), count: prot.filter((p) => p.g?.node === n.node).length }]));
    return prot.filter((p) => p.g?.node === sim && p.r.state !== 'stopped' && p.r.state !== 'disabled').map((p) => {
      const wants = p.g!.maxmem ?? 0;
      const to = Object.entries(room).filter(([, v]) => v.free >= wants).sort((a, b) => a[1].count - b[1].count)[0];
      if (to) { to[1].free -= wants; to[1].count++; }
      return { name: p.g!.name, vmid: p.g!.vmid, to: to?.[0] };
    });
  });

  async function load() {
    const [r, s, ru, o] = await Promise.all([kept<any[]>('/cluster/ha/resources'), kept<any[]>('/cluster/ha/status/current'), kept<any[]>('/cluster/ha/rules'), kept<any>('/cluster/options')]);
    res = r ?? (denied('/cluster/ha/resources') ? [] : res); lost = !r && !res; st = s ?? []; rules = ru ?? []; dc = o;
  }
  $effect(() => live(load));
  $effect(() => { if (!sim && online.length) sim = online[0].node!; });
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Console', '/'));
</script>

<Page title="High availability" buttons={[
    arm?.state === 'disarmed' ? { label: 'Turn failover on', run: () => armHa(), no } : arm && arm.state !== 'disarming' && { label: 'Turn failover off…', run: () => disarmHa(), no },
    { label: '+ Rule', run: () => addHaRule(), no }, { label: '+ Protect a guest', run: () => addHa(), no, look: 'main' }]}>
  {#if off}<NoticeTile kind="warn" title="Automatic failover is off." text={['If a node fails, its guests are not restarted elsewhere.', arm?.mode === 'ignore' ? 'Protected guests can be started and stopped by hand.' : 'Protected guests stay as they are until it is on again.']} />{/if}
  {#if fence && fence !== 'watchdog'}<NoticeTile kind="warn" title="This cluster is set to use hardware fencing." text={["Proxmox calls it experimental and unfinished, so don't count on it to bring guests back after a node fails. Its devices are listed in", { mono: '/etc/pve/ha/fence.cfg' }, ', which can only be edited on a node.']}
    buttons={[{ label: 'Use only the watchdog…', run: () => watchdogOnly(), no: need('Sys.Modify', '/') }]} />{/if}
  <StatsTile title="State" what="high availability" path="/cluster/ha/resources" error={lost ? "Couldn't read the state of high availability just now." : ''} items={res && [
    { label: 'Manager', dot: mgr && /active/.test(mgr.status) ? '' : 'w', val: mgr ? [/active/.test(mgr.status) ? 'active on' : 'idle on', { obj: { node: mgr.node ?? mgr.status.split(' ')[0] } }] : unread('/cluster/ha/status/current') ? "couldn't be read" : 'not running' },
    { label: 'Quorum', dot: quorum && /OK/.test(quorum.status) ? '' : !st.length && unread('/cluster/ha/status/current') ? 'o' : 'b', val: quorum?.status ?? '—' },
    { label: 'Protected guests', val: res.length },
    { label: 'Nodes ready', dot: lrm.every((l) => /active|idle/.test(l.status)) ? '' : 'w', val: `${lrm.filter((l) => /active|idle/.test(l.status)).length} of ${lrm.length}` },
    arm && { label: 'Automatic failover', dot: off ? 'w' : '', val: armedText(arm) },
    fence && arm?.state !== 'disarmed' && { label: 'A node cut off from the others', dot: fence === 'watchdog' ? '' : 'w', val: FENCING[fence] ?? fence },
  ]} />
  {#if res && !denied('/cluster/ha/resources')}
    {#if res.length}
      <LanesTile title="Where HA guests run" lanes={online.map((n) => { const here = prot.filter((p) => p.g?.node === n.node); return { name: n.node!, obj: { r: n }, note: `${here.length} HA`, chips: here.map((p) => ({
        label: p.g?.name ?? p.r.sid, obj: { vmid: p.r.sid }, tag: String(p.r.sid).startsWith('ct:') ? 'CT' as const : 'VM' as const, state: p.s?.state === 'migrate' || p.s?.state === 'relocate' ? 'moving' as const : p.r.state === 'started' ? '' as const : 'stopped' as const })) }; })} />
    {/if}
    <ListTile title="Protected guests" what="which guests are protected" path="/cluster/ha/resources" rows={prot} key={(p) => p.r.sid} link={(p) => p.g && `${p.g.type === 'qemu' ? 'vm' : 'ct'}/${p.g.vmid}`} cols={[
      { label: 'Guest', get: (p) => [{ obj: { vmid: p.r.sid }, text: p.g?.name ?? p.r.sid }, { small: `(${p.r.sid})`, adv: true }] },
      { label: 'Wanted', get: (p) => said(p.r.state) },
      { label: 'Now', get: (p) => ({ dot: p.s?.state === 'error' || p.s?.state === 'fence' ? 'b' : p.s?.state === 'started' || p.s?.state === 'stopped' ? '' : 'w', text: said(p.s?.state) ?? '—' }) },
      { label: 'Runs on', get: (p) => p.g?.node && { obj: { node: p.g.node } }, search: true, card: 'body' },
      { label: 'Max restarts', get: (p) => p.r.max_restart ?? 1, adv: true },
      { label: 'Max relocations', get: (p) => p.r.max_relocate ?? 1, adv: true },
    ]} acts={(p) => ({ no, label: p.r.sid, edit: () => editHa(p.r), del: () => delHa(p.r, p.g?.name ?? p.r.sid) })}
      empty={{ title: 'No guests are protected', text: 'HA restarts a protected guest on another node if its node fails. It needs at least three nodes (or a QDevice) and shared storage.' }} />
    <ListTile title="Rules" many={[{ label: 'Turn on', fits: (r) => !!+(r.disable ?? 0), no: () => no, run: toggleHaRule }, { label: 'Turn off', fits: (r) => !+(r.disable ?? 0), no: () => no, run: toggleHaRule }]} what="the rules" path="/cluster/ha/rules" rows={rules} key={(r) => r.rule} pick={false} off={(r) => !!+(r.disable ?? 0)} cols={[
      { label: 'Guests', get: (r) => joined(String(r.resources).split(',').map((sid) => ({ obj: { vmid: sid }, text: gOf(sid)?.name ?? sid }))) },
      { label: 'Rule', get: (r) => [r.type === 'node-affinity' ? [r.affinity === 'negative' ? 'away from' : +(r.strict ?? 0) ? 'only on' : 'prefers', joined(readPrio(r.nodes).map(([node, p]) => ({ obj: { node }, small: p ? ` (${p})` : undefined })))] : r.affinity === 'negative' ? 'keep apart' : 'keep together', !!+(r.disable ?? 0) && { chip: 'off' }] },
    ]} acts={(r) => ({ no, label: r.rule, extra: [[+(r.disable ?? 0) ? '▶' : '⏸', +(r.disable ?? 0) ? 'Turn on' : 'Turn off', () => toggleHaRule(r)]], edit: () => editHaRule(r), del: () => delHaRule(r) })}
      empty={{ title: 'No rules', text: 'A rule keeps guests together or apart, or on the nodes you choose.' }} />
    {#if dc}<FactsTile title="Choosing a node" facts={[{ label: 'HA picks a node', val: crsText(parts(dc.crs)), def: 'counts guests' }]} onEdit={() => editMigration(dc)} no={need('Sys.Modify', '/')} />{/if}
    {#if res.length}
      <ListTile title="If a node fails" rows={outcome} key={(o) => String(o.vmid)} pick={false} cols={[
        { label: 'Guest', get: (o) => ({ obj: { vmid: o.vmid }, text: o.name }) },
        { label: 'Then', get: (o) => (o.to ? ['restarts on', { obj: { node: o.to } }] : { text: 'no node has room', tone: 'bad', strong: true }) },
      ]} empty={{ title: 'Nothing would move', text: ['No running HA guests on', { obj: { node: sim } }, '.'] }} foot={["An estimate from memory use. HA's own scheduler decides."]}>
        {#snippet actions()}<label class="pick">Node goes down <select bind:value={sim}>{#each online as n (n.node)}<option value={n.node}>{dotChar(statusOf(n))} {n.node}</option>{/each}</select></label>{/snippet}
      </ListTile>
    {/if}
  {/if}
</Page>

<style>
  .pick { color: var(--mute); font-size: var(--fs-sm); display: inline-flex; align-items: center; gap: 6px; }
</style>
