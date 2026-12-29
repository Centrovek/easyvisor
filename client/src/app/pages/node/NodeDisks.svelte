<script lang="ts">
  // A node's physical disks (what each holds, SMART health and life left), and
  // what is made on them with the storages that use it. Empty disks can be set
  // up here, others wiped.
  import { CustomTile, ListTile, NoticeTile, Page, joined, type Cell, type Extra } from '../../tiles';
  import { denied, need, rootOnly } from '../../../lib/rights.svelte';
  import { live } from '../../../lib/guest.svelte';
  import { size } from '../../../lib/format';
  import { canInit, isDisk, short, usedFor, type Disk, type Stacks } from '../../../lib/diskrules';
  import { createOnDisk, init, poolDetails, readDisks, removeStack, smart, wipe } from '../../../lib/diskforms';
  import { cephOf, isEmpty, usersOf, type Stack } from '../../../lib/storageview';
  import { kept } from '../../../lib/api';

  let { node }: { node: string } = $props();
  let disks = $state<Disk[] | null>(null);
  let failed = $state(false);
  let stacks = $state<Stacks>({ vgs: [], thin: [], pools: [], dirs: [] });
  let busy = $state('');
  let cfgs = $state<any[] | null>(null);
  const healthy = (d: any) => !d.health || /PASSED|OK|UNKNOWN/i.test(d.health);
  const bad = $derived((disks ?? []).filter((d) => !healthy(d)).length);
  // a disk with partitions is described by them
  const holdsAny = (d: Disk) => !!usedFor(d) || d.parts.length > 0;

  type Line = { s: Stack; /** the Ceph OSD it belongs to */ ceph?: string; label: string; on: string; used?: number; total?: number; state?: string };
  const lines = $derived<Line[]>([
    ...(stacks.pools ?? []).map((p): Line => ({ s: { kind: 'zfs', name: p.name }, label: 'ZFS pool', on: (p.on ?? []).map((n) => { const d = disks?.find((x) => isDisk(n, x)); return d ? short(d.devpath) : n; }).join(', '), used: p.alloc, total: p.size, state: p.health })),
    ...(stacks.vgs ?? []).map((g): Line => ({ s: { kind: 'lvm', name: g.name }, ceph: cephOf(g, disks ?? []), label: 'LVM volume group', on: g.on.map(short).join(', '), used: g.size - g.free, total: g.size })),
    ...(stacks.thin ?? []).map((t): Line => ({ s: { kind: 'lvmthin', name: t.lv, vg: t.vg }, label: 'LVM-thin pool', on: `in ${t.vg}`, used: t.used, total: t.lv_size })),
    ...(stacks.dirs ?? []).map((d): Line => { const path = String(d.path); return { s: { kind: 'directory', name: path.split('/').pop()!, path }, label: `Folder (${d.type})`, on: path }; }),
  ]);
  const unread = $derived([!stacks.pools && 'ZFS pools', !stacks.vgs && 'volume groups', !stacks.thin && 'thin pools', !stacks.dirs && 'folders'].filter(Boolean).join(', '));

  async function load() {
    const [r, c] = await Promise.all([readDisks(node), kept<any[]>('/storage')]);
    cfgs = c;
    failed = !r.disks;
    if (r.disks) { disks = r.disks; stacks = r.stacks; }
  }
  $effect(() => { void node; return live(load); });
  /** Run an action once at a time, with its row marked. */
  async function go(key: string, f: () => Promise<void>) {
    if (busy) return;
    busy = key;
    try { await f(); } finally { busy = ''; }
    load();
  }
  const hidden = $derived(['zfs', 'lvm', 'lvmthin', 'directory'].map((k) => `/nodes/${node}/disks/${k}`).filter(denied));
  /** Every disk with its partitions under it. */
  const diskRows = $derived((disks ?? []).flatMap((d): { x: Disk; part: boolean }[] => [{ x: d, part: false }, ...d.parts.map((p) => ({ x: p as Disk, part: true }))]));
  /** The storages that keep their data on it; when there is none, that is worth knowing. */
  function usedBy(l: Line): Cell {
    if (l.ceph) return { text: l.ceph, to: 'ceph' };
    const on = usersOf(l.s, cfgs ?? [], node);
    if (on.length) return joined(on.map((c) => ({ text: c.storage, to: `storage/${c.storage}` })));
    // a storage this user may not see could still use it, and a volume group can hold the system
    return !cfgs || need('Datastore.Audit', '/storage') ? { text: 'unknown', tone: 'mute' } : l.s.kind === 'lvm' ? { text: l.s.name === 'pve' ? 'Proxmox itself' : 'no storage', tone: 'mute' } : { text: 'no storage yet', tone: 'warn' };
  }
  const wait = $derived(busy ? 'Wait until the running action is done' : '');
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', '/'));
</script>

<Page title="Disks" {node} buttons={[{ label: '+ Storage from a disk', run: () => go('new', () => createOnDisk(node)), no, off: !!busy, look: 'main' }]}
  sub={disks && [`${disks.length} disk${disks.length === 1 ? '' : 's'} ·`, bad ? { text: `${bad} with a health problem`, tone: 'bad' } : 'no health problems reported']}>
  <ListTile title="Physical disks" rows={disks && diskRows} key={(d) => d.x.devpath} sort="given" min={Infinity} what="this node's disks" path={`/nodes/${node}/disks/list`} why={need('Sys.Audit', `/nodes/${node}`)} error={disks === null && failed ? "Couldn't read this node's disks." : ''}
    indent={(d) => (d.part ? 1 : 0)} cols={[
      { label: 'Disk', get: (d) => [short(d.x.devpath), busy === d.x.devpath && { small: 'working…' }] },
      { label: 'Used for', get: (d) => { const u = usedFor(d.x); return u ? (u.startsWith('Ceph') ? { text: u, to: 'ceph' } : { chip: u }) : isEmpty(d.x) && !d.part ? [{ text: 'empty', tone: 'mute' }, '·', { text: 'Set up…', run: () => go(d.x.devpath, () => createOnDisk(node, { dev: d.x.devpath, done: load })), no: wait || no }] : { text: !d.part && d.x.parts.length ? `${d.x.parts.length} partition${d.x.parts.length === 1 ? '' : 's'}` : 'empty', tone: 'mute' }; }, search: true },
      { label: 'Size', get: (d) => size(d.x.size), sort: (d) => d.x.size ?? 0 },
      { label: 'Model', get: (d) => !d.part && (d.x.model || d.x.vendor), search: true, card: 'body' },
      { label: 'Health', get: (d) => !d.part && { dot: healthy(d.x) ? '' : 'b', text: d.x.health === 'PASSED' ? 'OK' : d.x.health || 'unknown' } },
      { label: 'Life left', get: (d) => { const life = !d.part && typeof d.x.wearout === 'number' ? d.x.wearout : null; return life !== null ? [`${life}%`, { bar: { value: 100 - life, max: 100 } }] : !d.part && { text: 'n/a', tone: 'mute' }; }, sort: (d) => Number(d.x.wearout ?? 101) },
      { label: 'Serial', get: (d) => !d.part && d.x.serial, adv: true, search: true },
      { label: 'Type', get: (d) => !d.part && (d.x.type || '').toUpperCase(), adv: true },
    ]} acts={(d) => ({ label: short(d.x.devpath), extra: [
      ...(d.part ? [] : [['ⓘ', 'Details', () => go('s' + d.x.devpath, () => smart(node, d.x)), wait || need('Sys.Audit', '/')] as Extra]),
      ...(!d.part && canInit(d.x) ? [['✚', 'Initialize', () => go(d.x.devpath, () => init(node, d.x.devpath)), wait || no] as Extra] : []),
      ...((d.part ? usedFor(d.x) : holdsAny(d.x) || d.x.gpt) ? [['⌫', 'Wipe…', () => go(d.x.devpath, () => wipe(node, d.x.devpath)), wait || rootOnly()] as Extra] : [])] })} />
  {#if disks}
    <ListTile title="Made on these disks" delMany={false} rows={lines} key={(l) => l.s.kind + (l.s.vg ?? '') + l.s.name} sort="given" cols={[
      { label: 'Name', get: (l) => (l.ceph ? [{ text: l.ceph, strong: true }, { small: l.s.name, adv: true }] : { text: l.s.name, strong: true }) },
      { label: 'Kind', get: (l) => l.label },
      { label: 'Where', get: (l) => l.on },
      { label: 'Storage', get: usedBy, card: 'body' },
      { label: 'Used', get: (l) => !!l.total && [`${size(l.used)} / ${size(l.total)}`, l.s.kind !== 'lvm' && { bar: { value: l.used ?? 0, max: l.total } }], sort: (l) => l.used ?? 0 },
      { label: 'State', get: (l) => l.state && { dot: l.state === 'ONLINE' ? '' : l.state === 'DEGRADED' ? 'w' : 'b', text: l.state === 'ONLINE' ? 'OK' : l.state.toLowerCase() } },
    ]} acts={(l) => ({ label: l.s.name, noDel: wait || no, extra: l.s.kind === 'zfs' ? [['ⓘ', 'Details', () => go('d' + l.s.name, () => poolDetails(node, l.s.name)), wait]] : [], del: () => go('r' + l.s.name, () => removeStack(node, l.s)) })}
      empty={{ title: 'Nothing yet', text: "ZFS pools, LVM and folder storages made on this node's disks show up here." }}
      foot={[lines.some((l) => l.s.kind === 'lvm') && 'A volume group counts space as used once it is given to a disk or thin pool, so a full one can be fine.']} />
    {#if unread}{#if hidden.length}<CustomTile what={`this node's ${unread}`} path={hidden} />{:else}<NoticeTile kind="warn" text={`Couldn't read this node's ${unread}.`} />{/if}{/if}
  {/if}
</Page>
