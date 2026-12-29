<script lang="ts">
  // The whole cluster's firewall in one picture: which guests and hypervisors
  // are guarded, which are open, and why. Read-only; a name opens its rules.
  import { CustomTile } from './tiles';
  import CellView from './tiles/CellView.svelte';
  import { opt } from '../lib/api';
  import { live } from '../lib/guest.svelte';
  import { cluster, guests, nodes, type Res } from '../lib/cluster.svelte';
  import { need } from '../lib/rights.svelte';
  import { groupsUsed, readGroups } from '../lib/firewall';
  import { portState, type Rule } from '../lib/nodefw';
  import { rulesOn } from '../lib/fwrisk';
  import { cardsOf, guestGuard, reachOf, sameReach, type Guarded, type Reach } from '../lib/fwpicture';

  let { opts, rules }: { /** the cluster firewall's options */ opts: any; rules: Rule[] } = $props();
  type One = { r: Res; state: Guarded; why: string };
  type Host = { r: Res; on: boolean | null; rules: Rule[] };
  let list = $state.raw<One[] | null>(null);
  let hosts = $state.raw<Host[]>([]);
  let groups = $state.raw<Record<string, Rule[]>>({});

  async function load() {
    const [g, h] = await Promise.all([
      Promise.all(guests().map(async (r): Promise<One> => {
        const B = `/nodes/${r.node}/${r.type}/${r.vmid}`, o = await opt<any>(B + '/firewall/options');
        const cfg = o && Number(o.enable) ? await opt<any>(B + '/config') : null;
        return { r, ...guestGuard(o, cfg && cardsOf(cfg)) };
      })),
      Promise.all(nodes().map(async (r): Promise<Host> => {
        const [o, l] = await Promise.all([opt<any>(`/nodes/${r.node}/firewall/options`), opt<Rule[]>(`/nodes/${r.node}/firewall/rules`)]);
        return { r, on: o && l ? o.enable !== 0 : null, rules: l ?? [] };
      })),
    ]);
    groups = await readGroups(groupsUsed([...rules, ...h.flatMap((x) => x.rules)]));
    list = g; hosts = h;
  }
  // Two questions to every guest, so not as often as other pages; again when guests come or go.
  const who = $derived([...guests(), ...nodes()].map((r) => r.id + '@' + r.node).sort().join());
  $effect(() => { if (cluster.loaded && who) return live(load, 120000); });

  const on = $derived(!!opts?.enable);
  const of = (s: Guarded) => (list ?? []).filter((x) => x.state === s);
  const up = $derived(hosts.filter((h) => h.on)), down = $derived(hosts.filter((h) => h.on === false)), lost = $derived(hosts.filter((h) => h.on === null));
  /** The hypervisors' default policy is to let everything in. */
  const lax = $derived(opts?.policy_in === 'ACCEPT');
  const reach = (port: number): Reach => sameReach(up.map((h) => {
    const s = portState(rulesOn({ opts, rules, groups, nodes: [], ceph: false, missed: [] }, { node: h.r.node!, opts: {}, rules: h.rules }), port);
    return reachOf(s.state, opts?.policy_in, s.by?.source);
  }));
  const WEB: Record<Reach, string> = { all: 'The web interface can be reached from anywhere.', some: 'Rules limit who can reach the web interface.', network: 'The web interface can be reached from the management network only.', nobody: 'Nobody can reach the web interface.', mixed: 'Who can reach the web interface differs per hypervisor.' };
  const SSH: Record<Reach, string> = { all: 'SSH can be reached from anywhere.', some: 'Rules limit who can reach SSH.', network: 'SSH can be reached from the management network only.', nobody: 'Nobody can reach SSH.', mixed: 'Who can reach SSH differs per hypervisor.' };

  type Zone = { key: string; tone: 'ok' | 'warn' | 'dk'; title: string; text: string; pass: string; items: { r: Res; why?: string }[] };
  const zones = $derived<Zone[]>(([
    { key: 'closed', tone: 'ok', title: 'Protected guests', text: 'Only what their rules allow gets in.', pass: 'by rule', items: of('closed') },
    { key: 'hosts', tone: lax ? 'warn' : 'ok', title: lax ? 'Partly protected hypervisors' : 'Protected hypervisors', text: `${WEB[reach(8006)]} ${SSH[reach(22)]}${lax ? ' Everything no rule blocks gets in.' : ''}`, pass: lax ? 'more than rules allow' : 'by rule', items: up },
    { key: 'part', tone: 'warn', title: 'Partly protected guests', text: 'Their firewall is on, but something passes it.', pass: 'more than rules allow', items: of('part') },
    { key: 'open', tone: 'warn', title: 'Open guests', text: 'Everything gets in.', pass: 'everything', items: of('open') },
    { key: 'down', tone: 'warn', title: 'Open hypervisors', text: 'Their own firewall is off, so all their ports can be reached.', pass: 'everything', items: down },
    { key: 'lost', tone: 'dk', title: 'Not known', text: "These couldn't be read.", pass: '?', items: [...of('unknown'), ...lost] },
  ] as Zone[]).filter((z) => z.items.length));
  const guarded = $derived(of('closed').length), open = $derived(of('open').length);
  const page = (r: Res) => (r.type === 'node' ? `node/${r.node}/fw` : `${r.type === 'qemu' ? 'vm' : 'ct'}/${r.vmid}/fw`);
  // Past this many the whole group is behind "Show all".
  const SHOW = 24;
  let all = $state<Record<string, boolean>>({});
</script>

<!-- custom: groups of names behind a wall, which no tile type has -->
<CustomTile title="Who is protected" loading={!list} empty={list && !zones.length ? { title: 'Nothing to show' } : null}
  foot={[!!need('VM.Audit', '/vms') && 'Only guests that you can see.']}>
  <p class="say">{#if !on}<b>The cluster firewall is off, so nothing is filtered anywhere.</b>{' '}This is how it would be with it on:{' '}{/if}{guarded === 1 ? '1 guest is protected.' : `${guarded} guests are protected.`}{' '}{#if open}{open === 1 ? '1 guest is open to everyone who can reach it.' : `${open} guests are open to everyone who can reach them.`}{/if}</p>
  <div class="zs" class:off={!on}>{#each zones as z (z.key)}<div class="z {z.tone}">
    <div class="ar"><span>{z.pass}</span><i></i></div>
    <div class="box"><b>{z.title}</b><small>{z.text}</small>
      <div class="ch">{#each all[z.key] ? z.items : z.items.slice(0, SHOW) as x (x.r.id)}<span title={x.why}><CellView c={{ obj: { r: x.r }, to: page(x.r) }} />{#if z.key === 'part' && x.why}<small>{x.why}</small>{/if}</span>{/each}
        {#if z.items.length > SHOW && !all[z.key]}<button onclick={() => (all[z.key] = true)}>{`Show all ${z.items.length}`}</button>{/if}</div></div>
  </div>{/each}</div>
</CustomTile>

<style>
  .say { margin: 0 0 14px; }
  .zs { display: grid; gap: 12px; }
  .z { display: grid; grid-template-columns: 150px minmax(0, 1fr); align-items: center; }
  .ok { --c: var(--ok); --w: var(--acc); } .warn { --c: var(--warn); --w: var(--warn); } .dk { --c: var(--mute); --w: var(--mute); }
  .ar { font-size: var(--fs-sm); text-align: center; }
  .ar i { display: block; position: relative; height: 2px; margin: 5px 9px 6px 0; background: var(--c); }
  .ar i::after { content: ''; position: absolute; right: -9px; top: -5px; border-left: 9px solid var(--c); border-top: 6px solid transparent; border-bottom: 6px solid transparent; }
  .box { border: 2px solid var(--w); border-radius: var(--r); background: var(--panel2); padding: 10px 12px; min-width: 0; }
  .off .box { border-style: dashed; }
  .off .ar { opacity: .5; }
  small { display: block; color: var(--mute); font-size: var(--fs-sm); }
  .ch { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  .ch > span { max-width: 100%; }
  .ch > button { background: var(--panel); border: 1px solid var(--line); border-radius: var(--cell-r); padding: 3px 9px; min-width: 0; color: inherit; font: inherit; }
  .ch > button { cursor: pointer; color: var(--acc); }
  @media (max-width: 700px) {
    .z { grid-template-columns: minmax(0, 1fr); }
    .ar { display: flex; align-items: center; gap: 8px; padding-left: 16px; }
    .ar i { width: 2px; height: 16px; margin: 0 6px 6px 0; order: -1; }
    .ar i::after { right: -5px; top: 12px; border-top: 8px solid var(--c); border-left: 6px solid transparent; border-right: 6px solid transparent; border-bottom: 0; }
  }
</style>
