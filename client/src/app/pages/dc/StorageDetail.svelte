<script lang="ts">
  // One storage: overview (with the nodes that use it), contents, settings and
  // overprovisioning.
  // Read-only (what's in use and what was promised to guests), except that
  // backups can be restored, protected and deleted from the contents, ISOs,
  // templates, OVA files and disk images deleted, and VMs made from the last two
  // or from the VMs of an ESXi host.
  import { BreakdownTile, CustomTile, FactsTile, ListTile, MeterTile, NoticeTile, Page, joined, type Cell } from '../../tiles';
  import { backupActs, backupMany, fileActs, fileLinks, restoreLink } from '../../rowacts';
  import { backupsHidden, denied, disksHidden, need, unread } from '../../../lib/rights.svelte';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { cluster, allGuests, nodes } from '../../../lib/cluster.svelte';
  import { size, pct } from '../../../lib/format';
  import { away, CONTENT, isShared, kindName, kindWhat, troubles } from '../../../lib/storageview';
  import { freeOf, watchFree } from '../../../lib/storagefree.svelte';
  import { troubleCell } from '../../storagecells';
  import { delStorage } from '../../../lib/editors';
  import { editStorage } from '../../../lib/storageforms';
  import { addImport, addIso, addTemplate, takes } from '../../../lib/downloads';
  import { go } from '../../router.svelte';
  import { hasActs, FILE_STORAGE } from '../../../lib/files';

  let { id, tab = '' }: { id: string; tab?: string } = $props();

  let cfg = $state<any>(null);
  let missing = $state(false);
  let lost = $state(false);
  /** Guests whose settings couldn't be read, so which disks they use isn't known. */
  let dark = $state<Set<string>>(new Set());
  /** The contents, or a part of them, couldn't be read. */
  let partly = $state(false);
  let vols = $state<any[] | null>(null);
  let refs = $state<Set<string>>(new Set());

  const per = $derived(cluster.resources.filter((r) => r.type === 'storage' && (r as any).storage === id).sort((a, b) => String(a.node).localeCompare(String(b.node))) as any[]);
  const avail = $derived(per.find((r) => r.status === 'available'));
  const shared = $derived(cfg ? isShared(cfg) : false);

  async function load() {
    // Proxmox shows one storage by itself only to who may change it, but the list to everyone who may see it
    const c = (await kept<any>(`/storage/${encodeURIComponent(id)}`)) ?? (denied(`/storage/${encodeURIComponent(id)}`) ? (await kept<any[]>('/storage'))?.find((x) => x.storage === id) : null);
    if (!c) { lost = !cfg && [`/storage/${encodeURIComponent(id)}`, '/storage'].some(unread); missing = !lost && !cfg; return; }
    cfg = c; missing = lost = false;
    // a shared storage looks the same from any node; a local one from each of its own
    const from = (isShared(c) ? per.filter((r) => r.status === 'available').slice(0, 1) : per.filter((r) => r.status === 'available')).map((r) => r.node);
    if (!from.length) return; // node list not in yet; runs again when it is
    const lists = await Promise.all(from.map(async (n) => ((await kept<any[]>(`/nodes/${n}/storage/${encodeURIComponent(id)}/content`)) ?? []).map((v) => ({ ...v, node: n }))));
    const all = lists.flat();
    // which volumes a guest's config still points at (others are left over)
    const owners = allGuests().filter((g) => all.some((v) => String(v.vmid) === String(g.vmid)));
    const cfgs = await Promise.all(owners.map((g) => kept<any>(`/nodes/${g.node}/${g.type}/${g.vmid}/config`)));
    const used = new Set<string>();
    for (const gc of cfgs) for (const v of Object.values(gc ?? {})) for (const vol of all) if (String(v).split(',')[0] === vol.volid || String(v).includes(vol.volid + ',')) used.add(vol.volid);
    refs = used; vols = all; dark = new Set(owners.filter((_, i) => !cfgs[i]).map((g) => String(g.vmid)));
    partly = from.some((n, i) => !lists[i].length && unread(`/nodes/${n}/storage/${encodeURIComponent(id)}/content`));
  }
  $effect(() => { void id; void !!avail; return live(load); });

  // where a new ISO or template can go: any one node for shared storage, a choice for local
  const reach = $derived(per.filter((r) => r.status === 'available').map((r) => String(r.node)));
  const target = () => ({ storage: id, nodes: shared ? reach.slice(0, 1) : reach, done: load });

  const NOVOLS = "Couldn't read what is on this storage just now.";
  const gOf = (vmid: any) => allGuests().find((g) => String(g.vmid) === String(vmid));
  const disks = $derived((vols ?? []).filter((v) => v.content === 'images' || v.content === 'rootdir'));
  /** How many guests on a node have a disk here. */
  const users = (n: string) => new Set(disks.filter((v) => gOf(v.vmid)?.node === n).map((v) => v.vmid)).size;
  /** Why guest disks may be missing from the list, which Proxmox doesn't say. */
  const noDisks = $derived(/images|rootdir/.test(cfg?.content ?? '') ? disksHidden(id) : '');
  const noBackups = $derived(/backup/.test(cfg?.content ?? '') ? backupsHidden('', id) : '');
  const left = $derived([...new Set([noDisks, noBackups])].filter(Boolean).join(' '));
  const hidden = (v: any) => !gOf(v.vmid) && !!need('VM.Audit', `/vms/${v.vmid}`);
  const owner = (v: any) => { const g = gOf(v.vmid); return g ? `${g.name}` : v.vmid ? (hidden(v) ? `guest ${v.vmid}, not yours to see` : `none (guest ${v.vmid} is gone)`) : 'none'; };
  const unused = (v: any) => (v.content === 'images' || v.content === 'rootdir') && !refs.has(v.volid) && !hidden(v) && !dark.has(String(v.vmid));
  const written = (v: any) => (v.used != null ? v.used : null);

  // totals for overview and overprovisioning
  const cap = $derived(avail?.maxdisk ?? 0);
  const usedB = $derived(avail?.disk ?? 0);
  const free = $derived(freeOf(avail));
  watchFree(() => per);
  // RBD and LVM-thin don't report how much of each disk is written; then only the storage total is known
  const hasUsed = $derived(disks.some((v) => v.used != null));
  const promised = $derived(disks.reduce((a, v) => a + (v.size || 0), 0));
  const writ = $derived(hasUsed ? disks.reduce((a, v) => a + (v.used ?? v.size ?? 0), 0) : usedB);
  const ratio = $derived(cap ? pct(promised, cap) : 0);
  const byGuest = $derived.by(() => {
    const m = new Map<string, { name: string; vmid?: number; size: number; used: number; stopped: boolean }>();
    for (const v of disks) {
      const g = gOf(v.vmid), k = g ? String(g.vmid) : v.volid;
      const e = m.get(k) ?? { name: g ? `${g.name}` : owner(v), vmid: g?.vmid, size: 0, used: 0, stopped: g?.status === 'stopped' };
      e.size += v.size || 0; e.used += v.used ?? v.size ?? 0; m.set(k, e);
    }
    return [...m.values()].sort((a, b) => b.size - a.size);
  });
  const types = $derived.by(() => {
    const m = new Map<string, { n: number; b: number }>();
    for (const v of vols ?? []) { const e = m.get(v.content) ?? { n: 0, b: 0 }; e.n++; e.b += v.size || 0; m.set(v.content, e); }
    return [...m];
  });
  const wrong = $derived(cfg?.disable ? [] : troubles({ used: usedB, total: cap, promised: noDisks || (!shared && per.length > 1) ? 0 : promised, lost: away(per, nodes()), reach: per.filter((r) => r.status === 'available').length }));
  const guestsHere = $derived(/images|rootdir/.test(cfg?.content ?? ''));
  /** A node's state for this storage. */
  const stateOn = (n: string): Cell => {
    const r = on(n);
    return cfg.disable ? { dot: 'o', text: 'turned off' } : !onNodes.includes(n) ? { dot: 'o', text: 'not for this node' } : !r ? { dot: 'o', text: 'unknown' } : r.status === 'available' ? { dot: '', text: shared ? 'reaches it' : 'ok' } : { dot: 'b', text: 'not reachable' };
  };
  const usersOn = (n: string): Cell => {
    const k = users(n);
    if (vols === null) return avail ? '…' : null;
    if (!k && (shared ? partly : unread(`/nodes/${n}/storage/${encodeURIComponent(id)}/content`))) return "couldn't be read";
    return !noDisks ? k : k ? `${k} that you can see` : 'none you can see';
  };
  const nUnused = $derived((vols ?? []).filter(unused));
  const volName = (v: any) => String(v.volid).split(':').slice(1).join(':');

  const KNOWN = new Set(['storage', 'type', 'content', 'nodes', 'disable', 'shared', 'digest']);
  const extra = $derived(cfg ? Object.entries(cfg).filter(([k]) => !KNOWN.has(k)) : []);
  const allNodes = $derived(nodes().map((n) => n.node!));
  const onNodes = $derived(cfg?.nodes ? String(cfg.nodes).split(',') : allNodes);
  const contentKinds = $derived(String(cfg?.content ?? '').split(',').filter(Boolean));
  const LABEL: Record<string, string> = { pool: 'Pool', krbd: 'KRBD', monhost: 'Monitors', server: 'Server', export: 'Export', path: 'Path', share: 'Share', datastore: 'Datastore', username: 'User', fingerprint: 'Fingerprint', 'prune-backups': 'Keep backups', vgname: 'Volume group', thinpool: 'Thin pool', 'max-protected-backups': 'Max protected backups', namespace: 'Namespace', sparse: 'Thin', blocksize: 'Block size', portal: 'Portal', portals: 'Portals', target: 'Target', subsysnqn: 'Subsystem', base: 'Made on', saferemove: 'Overwrite deleted disks', 'fs-name': 'File system', iscsiprovider: 'iSCSI software', options: 'Mount options' };
  const crumb = $derived<[string, string][]>([['Storage', 'storage'], [id, `storage/${id}`]]);
  const on = (n: string) => per.find((x) => x.node === n);
  const noFiles = $derived(need('Datastore.AllocateTemplate', `/storage/${id}`));
  const noEdit = $derived(need('Datastore.Allocate', '/storage'));
  /** Whether anything here has a main action, such as restoring a backup. */
  const links = $derived((vols ?? []).some((v) => v.content === 'backup' || v.content === 'import'));
</script>

{#if lost}
  <Page title={id} crumb={[['Storage', 'storage']]}><NoticeTile kind="warn" text="Couldn't read this storage just now." /></Page>
{:else if missing}
  <Page title={id} crumb={[['Storage', 'storage']]}><NoticeTile title={need('Datastore.Audit', '/storage') ? `${id}: not found, or no access` : `No storage called ${id}`} text={need('Datastore.Audit', '/storage') ? 'It may have been removed, or you may not see it.' : 'It may have been removed.'} /></Page>
{:else if !cfg}
  <Page title={id} crumb={[['Storage', 'storage']]}><CustomTile loading /></Page>
{:else if !tab || tab === 'nodes'}
  <Page title={{ dot: cfg.disable ? 'o' : !avail ? 'b' : wrong.length ? 'w' : '', text: id }} crumb={[['Storage', 'storage']]}
    sub={[{ chip: kindName(cfg.type) }, kindWhat(cfg.type) && `${kindWhat(cfg.type)} ·`, shared ? `shared across ${onNodes.length} node${onNodes.length === 1 ? '' : 's'}` : ['local on', joined((per.length ? per.map((r) => r.node) : onNodes).map((n) => ({ obj: { node: n } })))], cfg.pool && ['· pool', { mono: cfg.pool }], cfg.server && `· ${cfg.server}`]}>
    {#if cfg.disable}<NoticeTile title="Turned off" text={['No node uses it now. What is on it stays. Turn it on again in', { text: 'Settings', to: `storage/${id}/settings` }, '.']} />
    {:else if wrong.length}<NoticeTile kind={wrong.some((t) => t.sev === 'b') ? 'bad' : 'warn'} title="Needs a look" text={wrong.map((t, i): Cell => [troubleCell(t), i < wrong.length - 1 && '·'])} />{/if}
    <MeterTile title="Capacity" pin={{ k: 'store', stores: shared ? [id] : per.map((r) => `${id}@${r.node}`) }} summary={avail ? `${size(free)} free` : cfg.disable ? '' : 'not reachable'} bars={avail ? [
      { label: 'Used', value: usedB, max: cap, text: `${size(usedB)} of ${size(cap)} · ${pct(usedB, cap)}%` },
      ...(promised && !noDisks ? [{ label: 'Promised to guests', value: promised, max: cap, warn: 100, bad: 150, striped: true, text: `${size(promised)} · ${ratio}%` }] : []),
    ] : []} empty={cfg.disable ? { title: 'Turned off' } : { title: 'Not reachable', text: 'No node can use this storage now.' }} foot={[!!promised && !noDisks && !!avail && { text: 'Overprovisioning', to: `storage/${id}/prov` }]} />
    {#if avail || vols}<ListTile title="Content types" error={partly && !vols?.length ? NOVOLS : ''} rows={vols && types} key={([t]) => t} sort={[1, -1]} pick={false} cols={[{ label: 'Type', get: ([t]) => CONTENT[t] ?? t }, { label: 'Size', get: ([, e]) => size(e.b), sort: ([, e]) => e.b }, { label: 'Items', get: ([, e]) => e.n, sort: ([, e]) => e.n }]} empty={{ title: left ? 'Nothing that you can see' : 'Empty' }} foot={[left && `Some of it may be left out. ${left}`]} />
    {#if guestsHere || byGuest.length}<BreakdownTile title={hasUsed ? 'Top users of space' : 'Biggest disks'} items={vols && byGuest.map((g) => ({ label: g.name, value: g.used, obj: g.vmid ? { vmid: g.vmid } : undefined }))} fmt={size} error={partly && !vols?.length ? NOVOLS : ''} empty={{ title: 'No guest disks here' }} what="the guest disks here" why={vols && !byGuest.length ? noDisks : ''}
      foot={[!!noDisks && !!byGuest.length && `Only the disks that you can see. ${noDisks}`, !hasUsed && !!byGuest.length && `${kindName(cfg.type)} doesn't report how much of each disk is written, so this is by disk size.`, !!byGuest.length && { text: 'See all contents', to: `storage/${id}/contents` }]} />{/if}{/if}
    <ListTile title="Nodes" rows={allNodes} key={(n) => n} pick={false} off={(n) => !onNodes.includes(n)} cols={[
      { label: 'Node', get: (n) => ({ obj: { node: n } }) },
      { label: 'State', get: stateOn },
      guestsHere && { label: 'Guests', get: usersOn, sort: users },
      !shared && per.length > 1 && { label: 'Free', get: (n) => { const r = on(n); return !!r?.maxdisk && size(freeOf(r)); }, sort: (n) => freeOf(on(n)) },
    ]} foot={[cfg.type === 'rbd' && { text: cfg.krbd ? 'Client: kernel RBD (krbd).' : 'Client: librbd (QEMU).', adv: true }, !!noDisks && `Some guests may be left out. ${noDisks}`]} />
  </Page>
{:else if tab === 'prov'}
  <Page title="Overprovisioning" {crumb} advanced sub={`How much disk space guests were promised compared with what ${id} can actually hold.`}>
    {#if vols === null}<CustomTile title="Overprovisioning" loading />
    {:else if noDisks}<CustomTile title="Overprovisioning" what={`all the guest disks on ${id}, so this can't be worked out`} why={noDisks} />
    {:else if !promised && partly}<NoticeTile kind="warn" text={NOVOLS} />
    {:else if !promised || !cap}<NoticeTile title="Nothing promised" text={cfg.type === 'dir' || cfg.type === 'nfs' || cfg.type === 'cifs' ? `${id} holds no guest disks, or only files whose size is fixed.` : `${id} holds no guest disks.`} />
    {:else}
      <MeterTile title="Overprovisioning" chip={{ chip: ratio > 100 ? `${ratio}% · watch` : `${ratio}%` }} scale={Math.max(cap, promised)} bars={[
        { label: 'Capacity', value: cap, max: cap, warn: 101, bad: 101, striped: true, text: size(cap) },
        { label: 'Promised to guests', value: promised, max: cap, warn: 100, bad: 150, text: size(promised) },
        { label: hasUsed ? 'Actually written' : 'Used on the storage', value: writ, max: cap, text: size(writ) },
      ]} foot={promised > cap ? [`Overcommitted by ${size(promised - cap)}.`, `Guests would fill it if they used ${pct(cap, promised)}% of their disks. Today they use ${pct(writ, promised)}%.`] : [`Room left if every disk filled up: ${size(Math.max(0, usedB + free - promised))}.`]} />
      <ListTile title="Biggest promises" rows={byGuest} key={(g) => g.name + g.vmid} sort={[1, -1]} pick={false} cols={[
        { label: 'Guest', get: (g) => (g.vmid ? { obj: { vmid: g.vmid }, text: g.name } : g.name) },
        { label: 'Disk size', get: (g) => size(g.size), sort: (g) => g.size },
        { label: 'Written', get: (g) => hasUsed && [size(g.used), { bar: { value: g.used, max: g.size } }], sort: (g) => g.used },
      ]} />
    {/if}
  </Page>
{:else if tab === 'contents'}
  <Page title="Contents" {crumb} buttons={!reach.length ? [] : [
      takes(cfg.content, 'iso') && { label: '+ ISO', run: () => addIso(target()), no: noFiles }, takes(cfg.content, 'vztmpl') && { label: '+ Template', run: () => addTemplate(target()), no: noFiles },
      takes(cfg.content, 'import') && cfg.type !== 'esxi' && { label: '+ OVA or disk image', run: () => addImport(target()), no: noFiles }]}>
    <ListTile title="Files and disks" error={partly && !vols?.length ? NOVOLS : ''} rows={vols} key={(v) => v.node + v.volid} many={backupMany((v: any) => v.content === 'backup' && { ...v, storage: id }, load)} sort={[2, -1]} search={1}
      filters={[['VM disks', (v) => v.content === 'images'], ['CT volumes', (v) => v.content === 'rootdir'], ['Other files', (v) => v.content !== 'images' && v.content !== 'rootdir'], ['Unused', unused]]} cols={[
        { label: 'Name', get: (v) => [{ mono: volName(v) }, !!v.protected && { chip: 'Protected', title: "It can't be deleted until you unprotect it" }, v.notes && { small: v.notes, br: true }] },
        { label: 'Type', get: (v) => CONTENT[v.content] ?? v.content, card: 'tag' },
        { label: 'Size', get: (v) => (v.size || v.format !== 'vmx') && size(v.size), sort: (v) => v.size || 0 },
        { label: 'Written', get: (v) => written(v) != null && size(written(v)), sort: (v) => written(v) ?? -1, hideNarrow: true },
        { label: 'Belongs to', search: true, get: (v) => (gOf(v.vmid) ? [{ obj: { vmid: v.vmid } }, unused(v) && { text: '· not attached', tone: 'warn' }] : unused(v) ? { dot: 'w', text: owner(v), tone: 'warn' } : v.vmid && owner(v)) },
        !shared && { label: 'Node', get: (v) => ({ obj: { node: v.node } }) },
        links && { label: 'Use it', get: (v) => (v.content === 'backup' ? restoreLink({ ...v, storage: id }, 'new', load) : hasActs(v) && fileLinks({ ...v, storage: id }, shared ? reach : [v.node], load)) },
      ]} acts={(v) => (v.content === 'backup' ? backupActs({ ...v, storage: id }, load) : hasActs(v) && fileActs({ ...v, storage: id }, shared, load))}
      empty={{ title: left ? 'Nothing that you can see' : 'Empty' }} foot={[
        left && `Some of it may be left out. ${left}`,
        !!nUnused.length && `${nUnused.length} disk${nUnused.length === 1 ? '' : 's'} belong${nUnused.length === 1 ? 's' : ''} to no guest config and use${nUnused.length === 1 ? 's' : ''} ${size(nUnused.reduce((a, v) => a + (v.used ?? v.size ?? 0), 0))}.`,
        cfg.type === 'esxi' && `These are the VMs on ${cfg.server ?? 'the ESXi host'}. Import a few at a time, because ESXi limits its connections. Disks on vSAN or encrypted ones can't be imported, and VMs with snapshots copy slowly.`,
        FILE_STORAGE.includes(cfg.type) && !takes(cfg.content, 'import') && ['To keep OVA files and disk images here and make VMs from them, turn on Imports in', { text: 'Settings', to: `storage/${id}/settings` }, '(Proxmox VE 8.3 or later).']]} />
  </Page>
{:else if tab === 'settings'}
  <Page title="Settings" {crumb} buttons={[{ label: 'Delete…', run: async () => { if (await delStorage(cfg)) go('storage'); }, no: noEdit }, { label: 'Edit', run: () => editStorage(cfg), no: noEdit, look: 'main' }]}>
    <FactsTile title="General" facts={[
      { label: 'Name', val: id }, { label: 'Enabled', help: 'Off hides it from all nodes without deleting it', val: cfg.disable ? 'no' : 'yes' },
      { label: 'Type', val: kindName(cfg.type) }, { label: 'Shared', val: shared ? 'yes' : 'no' }]} />
    <ListTile title="Available on" summary={`${onNodes.length} of ${allNodes.length} nodes`} rows={allNodes} key={(n) => n} pick={false} off={(n) => !onNodes.includes(n)} cols={[{ label: 'Node', get: (n) => ({ obj: { node: n } }) }, { label: 'Uses it', get: (n) => (onNodes.includes(n) ? 'yes' : 'no') }]} />
    <ListTile title="Content types" summary="what data is stored here" rows={Object.entries(CONTENT)} key={([k]) => k} sort="given" pick={false} off={([k]) => !contentKinds.includes(k)} cols={[{ label: 'Type', get: ([, l]) => l }, { label: 'Kept here', get: ([k]) => (contentKinds.includes(k) ? 'yes' : 'no') }]} />
    {#if extra.length}<FactsTile title={kindName(cfg.type)} facts={extra.map(([k, v]) => ({ label: LABEL[k] ?? k, val: k === 'krbd' || k === 'sparse' ? (v ? 'on' : 'off') : { mono: String(v) } }))}
      foot={['The name, server, path and pool are fixed once a storage exists, as in Proxmox. To change those, remove it and add it again; the data stays.']} />{/if}
  </Page>
{/if}
