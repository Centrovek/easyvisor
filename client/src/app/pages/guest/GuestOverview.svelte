<script lang="ts">
  // Overview for a container or a VM: usage, summary, protection (backups,
  // snapshots, HA), hardware at a glance and recent tasks.
  import { said } from '../../../lib/lang';
  import { backupsHidden, denied, need, unread } from '../../../lib/rights.svelte';
  import { FactsTile, ListTile, MeterTile, NoticeTile, Page } from '../../tiles';
  import { taskCols } from '../../columns';
  import GuestHeader from './GuestHeader.svelte';
  import { pulse } from '../../../lib/livefeed.svelte';
  import History from '../../History.svelte';
  import CommunityScript from './CommunityScript.svelte';
  import { kept } from '../../../lib/api';
  import { agentOn } from '../../../lib/guestoptions';
  import { agentAddresses } from '../../../lib/agentip';
  import { guestOf, base, kv, live, backupsOf, type Kind } from '../../../lib/guest.svelte';
  import { openTaskLog } from '../../../lib/logview.svelte';
  import { size, ago, decimal } from '../../../lib/format';

  let { kind, vmid }: { kind: Kind; vmid: string } = $props();

  const g = $derived(guestOf(kind, vmid));
  let cfg = $state<any>(null);
  let cur = $state<any>(null);
  let ips = $state<string[]>([]);
  let snaps = $state<any[]>([]);
  let ha = $state<any>(null);
  let lastBackup = $state<any>(null);
  /** A backup storage couldn't be read, so finding no backup says nothing. */
  let missed = $state(false);
  let off = $state<string[]>([]);
  let tasks = $state<any[]>([]);

  async function load() {
    const gg = guestOf(kind, vmid);
    if (!gg) return;
    const B = base(kind, gg);
    const [[c, s, i], sn, h, t] = await Promise.all([
      Promise.all([kept<any>(B + '/config'), kept<any>(B + '/status/current')]).then(async ([c, s]) => [c, s,
        kind === 'ct' ? await kept<any[]>(B + '/interfaces') : await agentAddresses(B, agentOn(c?.agent), s)] as const),
      kept<any[]>(B + '/snapshot'), kept<any[]>('/cluster/ha/resources'), kept<any[]>(`/nodes/${gg.node}/tasks?vmid=${gg.vmid}&limit=5`),
    ]);
    cfg = c; cur = s; snaps = (sn ?? []).filter((x) => x.name !== 'current'); tasks = t ?? [];
    ha = (h ?? []).find((x) => x.sid === (kind === 'vm' ? 'vm:' : 'ct:') + gg.vmid) ?? null;
    ips = kind === 'vm' ? (i as string[])
      : (i ?? []).filter((x: any) => x.name !== 'lo').flatMap((x: any) => String(x.inet ?? '').split(/\s+/).filter(Boolean).map((a) => a.split('/')[0]));
    const b = await backupsOf(gg.node!, gg.vmid!);
    lastBackup = b[0] ?? null; missed = b.missed; off = b.off;
  }
  $effect(() => live(load));
  // the usage at the top and the live graphs
  const isTemplate = $derived(!!g?.template);
  const at = $derived(g ? base(kind, g) : '');
  $effect(() => { if (at && !isTemplate) return pulse(at + '/status/current', (s) => { cur = s; }); });

  const run = $derived(cur?.status === 'running');
  const ready = $derived(!!cfg && !!cur);
  const disks = $derived(cfg ? Object.entries(cfg).filter(([k, v]) => /^(scsi|virtio|sata|ide|efidisk|tpmstate)\d+$/.test(k) && !/media=cdrom|cloudinit/.test(String(v))) : []);
  const nics = $derived(cfg ? Object.entries(cfg).filter(([k]) => /^net\d+$/.test(k)) : []);
  const mps = $derived(cfg ? Object.entries(cfg).filter(([k]) => /^mp\d+$/.test(k)) : []);
  const backupAge = $derived(lastBackup ? (Date.now() / 1000 - lastBackup.ctime) / 86400 : null);
  /** Some storage may be hidden from the user, so finding no backup doesn't mean there is none. */
  const partial = $derived(!!backupsHidden(vmid));
  const haState = $derived<string | undefined>(ha?.state ?? g?.hastate);
  const OS: Record<string, string> = { l26: 'Linux 2.6–6.x', win11: 'Windows 11', win10: 'Windows 10', other: 'Other' };
  const vmNic = (v: unknown) => { const o = kv(v); const model = Object.keys(o).find((k) => ['virtio', 'e1000', 'e1000e', 'rtl8139', 'vmxnet3'].includes(k)); return { model, mac: model ? o[model] : '', bridge: o.bridge, tag: o.tag, fw: o.firewall === '1' }; };
</script>

<Page>
  {#snippet header()}<GuestHeader {kind} {vmid} extra={[g?.template && 'template', (g?.lock === 'clone' || g?.lock === 'create') && 'still being created', kind === 'ct' && cfg && `${cfg.unprivileged ? 'unprivileged' : 'privileged'} · ${cfg.ostype ?? 'Linux'}`].filter(Boolean).join(' · ')} />{/snippet}
  {#if !g}<NoticeTile title="Not found" text={kind === 'vm' ? `There's no VM ${vmid} on this cluster.` : `There's no container ${vmid} on this cluster.`} />
  {:else}
    <MeterTile title="Usage" what="this guest's state" path={base(kind, g) + '/status/current'} bars={cur && [
      { label: 'CPU', value: Math.max(0, cur.cpu ?? 0), max: 1, text: `${Math.round(Math.max(0, cur.cpu ?? 0) * 100)}% of ${cur.cpus} core${cur.cpus > 1 ? 's' : ''}` },
      { label: 'Memory', value: cur.mem ?? 0, max: cur.maxmem, text: `${size(cur.mem)} of ${size(cur.maxmem)}` },
      ...(kind === 'ct' ? [{ label: 'Root disk', value: cur.disk ?? 0, max: cur.maxdisk, text: `${size(cur.disk)} of ${size(cur.maxdisk)}` }] : []),
    ]} foot={[kind === 'vm' && cur && `Disk: ${size(cur.maxdisk)} allocated`]} />
    <FactsTile title="Summary" what="this guest's settings" path={base(kind, g) + '/config'} facts={!ready ? null : [
      { label: 'IP', val: ips.length ? ips.join(', ') : run ? (kind === 'vm' && denied(base(kind, g) + '/agent/network-get-interfaces') ? 'you may not see it' : kind === 'vm' ? (agentOn(cfg.agent) ? 'agent not answering' : 'no guest agent') : 'none yet') : '—' },
      ...(kind === 'ct' ? [
        { label: 'Hostname', val: cfg.hostname },
        { label: 'Mounts', val: mps.length ? mps.map(([k, v]) => `${k} ${kv(v).mp ?? ''}`).join(', ') : 'none' },
        { label: 'Privilege', val: cfg.unprivileged ? 'unprivileged' : 'privileged' },
      ] : [
        { label: 'OS', val: OS[cfg.ostype] ?? cfg.ostype },
        { label: 'Disk', val: disks[0] ? `${String(kv(disks[0][1])._).split(':')[0]} · ${kv(disks[0][1]).size ?? ''}` : 'none' },
        { label: 'Network', val: nics[0] ? `${vmNic(nics[0][1]).bridge}${vmNic(nics[0][1]).tag ? ' · VLAN ' + vmNic(nics[0][1]).tag : ''}` : 'none' },
      ]),
      { label: 'Start at boot', val: cfg.onboot ? 'yes' : 'no' },
      { label: 'Config', adv: true, val: { mono: `/etc/pve/${kind === 'vm' ? 'qemu-server' : 'lxc'}/${vmid}.conf` } },
    ]} />
    <FactsTile title="Protection" what="this guest's settings" path={base(kind, g) + '/config'} facts={!ready ? null : [
      { label: 'Last backup', dot: backupAge == null ? (partial || missed || off.length ? 'o' : 'w') : backupAge > 2 ? 'w' : '', val: lastBackup ? `${ago(lastBackup.ctime)} · ${size(lastBackup.size)}` : partial ? 'none that you can see' : missed ? "couldn't be read" : off.length ? `none, but ${off.join(', ')} can't be reached` : 'never' },
      { label: 'Snapshots', val: snaps.length ? `${snaps.length} · newest ${ago(Math.max(...snaps.map((x) => x.snaptime ?? 0)))}` : unread(base(kind, g) + '/snapshot') ? "couldn't be read" : 'none' },
      { label: 'HA', dot: haState && haState !== 'started' ? 'w' : !haState && (denied('/cluster/ha/resources') || unread('/cluster/ha/resources')) ? 'o' : '', val: said(haState) ?? (denied('/cluster/ha/resources') ? 'you may not see it' : unread('/cluster/ha/resources') ? "couldn't be read" : 'not managed') },
    ]} />
    {#if kind === 'vm'}
      <FactsTile title="Hardware" what="this guest's settings" path={base(kind, g) + '/config'} facts={!ready ? null : [
        { label: 'Processors', val: `${(+cfg.cores || 1) * (+cfg.sockets || 1)} · ${cfg.cpu ?? 'kvm64'}` },
        { label: 'Memory', val: (+cfg.memory || 512) >= 1024 ? `${decimal(+cfg.memory / 1024)} GB` : `${+cfg.memory || 512} MB` },
        { label: 'BIOS / machine', val: `${cfg.bios === 'ovmf' ? 'OVMF (UEFI)' : 'SeaBIOS'} · ${cfg.machine ?? 'i440fx'}` },
        ...disks.map(([k, v]) => ({ label: k, val: `${kv(v)._} · ${kv(v).size ?? ''}` })),
        ...nics.map(([k, v]) => ({ label: k, val: `${vmNic(v).model} · ${vmNic(v).bridge}${vmNic(v).tag ? ' · tag ' + vmNic(v).tag : ''}${vmNic(v).fw ? ' · firewall on' : ''}` })),
      ]} />
    {/if}
    <CommunityScript {g} {cfg} running={run} />
    <ListTile title="Recent tasks" what="the tasks" path={`/nodes/${g.node}/tasks`} rows={ready ? tasks : null} key={(t) => t.upid} sort="given" pick={false} summary="" onRow={(t) => openTaskLog({ ...t, node: g!.node! })} cols={taskCols('what', 'when')} empty={{ title: need('Sys.Audit', `/nodes/${g.node}`) ? 'None that you started' : 'None yet' }} />
    <History path={at} kind="guest" now={cur} />
  {/if}
</Page>
