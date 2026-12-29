// Setting up a node's disks: give one a partition table, wipe it, turn it into
// storage (ZFS, LVM-thin, LVM or a folder), and take that apart again. All
// through Proxmox's own calls; the rules are in diskrules.ts.
import { get, opt, taskOk, waitTask, write } from './api';
import { allGuests, nodes } from './cluster.svelte';
import { powerState } from './power';
import { ask, type Fact } from './confirm.svelte';
import { openForm, clean, type Field, type Opt } from './form.svelte';
import { size } from './format';
import { canInit, capacity, holds, isDraid, LAYOUTS, layoutError, leaves, nodesLeft, poolName, poolText, readVgs, short, smartText, wipeBlock, withParts, type Disk, type Pool, type Stacks } from './diskrules';
import { storageName } from './storagetypes';
import { sitsOn, type Stack } from './storageview';

type Row = Record<string, any>;
const say = (title: string, body?: string, pre?: string) => ask({ level: 'block', title, body, pre });
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Everything the Disks page shows, and what the checks need. */
export async function readDisks(node: string): Promise<{ disks: Disk[] | null; stacks: Stacks }> {
  const B = `/nodes/${node}/disks`;
  const [list, lvm, thin, zfs, dirs] = await Promise.all([opt<Row[]>(B + '/list?include-partitions=1'), opt<Row>(B + '/lvm'), opt<Row[]>(B + '/lvmthin'), opt<Row[]>(B + '/zfs'), opt<Row[]>(B + '/directory')]);
  const pools = zfs && await Promise.all(zfs.map(async (p): Promise<Pool> => {
    const d = await opt<Row>(`${B}/zfs/${encodeURIComponent(p.name)}`);
    return { name: p.name, size: p.size, alloc: p.alloc, health: p.health, on: d ? leaves(d) : null };
  }));
  return { disks: list && withParts(list), stacks: { vgs: readVgs(lvm), thin, pools, dirs } };
}

/** Start a disk task and report a failure. */
async function run(node: string, failed: string, start: () => Promise<string>) {
  try {
    const st = await waitTask(node, await start(), 600);
    if (!taskOk(st)) await say(failed, st === 'timeout' ? 'Still running; see Tasks.' : st);
  } catch (e) { await say(failed, why(e)); }
}
const describe = (d: Row) => [d.model && d.model !== 'unknown' ? d.model : d.vendor, size(d.size), d.serial && d.serial !== 'unknown' ? `serial ${d.serial}` : ''].filter(Boolean).join(' · ');

/** Read the disk again, so nothing is decided on an old list. */
async function fresh(node: string, dev: string, title: string) {
  const { disks, stacks } = await readDisks(node);
  const d = disks?.find((x) => x.devpath === dev || x.parts.some((p) => p.devpath === dev));
  if (!d) { await say(title, disks ? `${node} doesn't list ${short(dev)} any more.` : `Couldn't read the disks of ${node}.`); return null; }
  return { d, part: d.parts.find((p) => p.devpath === dev), stacks, disks: disks! };
}

export async function wipe(node: string, dev: string) {
  const name = short(dev), title = `Can't wipe ${name}`;
  const f = await fresh(node, dev, title);
  if (!f) return;
  const no = wipeBlock(f.d, f.stacks, f.disks, f.part);
  if (no) { await say(title, no); return; }
  const lost: Fact[] = holds(f.d, f.part).map((t) => ({ k: 'w', t: 'Lost: ' + t }));
  const ok = await ask({ level: 'typed', danger: true, name, ok: 'Wipe', title: `Wipe ${name} on ${node}?`,
    body: `${f.part ? `A partition of ${short(f.d.devpath)}: ` : ''}${describe(f.part ? { ...f.d, size: f.part.size } : f.d)}. ${f.part ? 'The data on it is' : 'All partitions and data on it are'} gone for good. This can't be undone.`,
    facts: lost.length ? lost : [{ t: 'Proxmox sees nothing on it' }] });
  if (ok) await run(node, `Wiping ${name} didn't finish`, () => write('PUT', `/nodes/${node}/disks/wipedisk`, { disk: dev }));
}

export async function init(node: string, dev: string) {
  const name = short(dev), title = `Can't initialize ${name}`;
  const f = await fresh(node, dev, title);
  if (!f) return;
  if (f.part || !canInit(f.d)) { await say(title, 'It has a partition table or data already. Wipe it first.'); return; }
  if (await ask({ level: 'quick', ok: 'Initialize', title: `Initialize ${name} on ${node}?`, body: `${describe(f.d)}. Writes an empty partition table (GPT). Only needed if you want to make partitions yourself; storage can be made on it without this.` }))
    await run(node, `Initializing ${name} didn't finish`, () => write('POST', `/nodes/${node}/disks/initgpt`, { disk: dev }));
}

export async function smart(node: string, d: Row) {
  const title = `Health of ${short(d.devpath)}`;
  try {
    const s = await opt<Row>(`/nodes/${node}/disks/smart?disk=${encodeURIComponent(d.devpath)}`);
    if (!s) { await say(title, "The node couldn't read it. Virtual disks and disks behind some RAID controllers don't report their health."); return; }
    await say(title, `${describe(d)}. The disk's own verdict: ${s.health ?? 'unknown'}.`, smartText(s));
  } catch (e) { await say(title, why(e)); }
}

export async function poolDetails(node: string, name: string) {
  const d = await opt<Row>(`/nodes/${node}/disks/zfs/${encodeURIComponent(name)}`);
  await say(`ZFS pool ${name}`, d ? undefined : "Couldn't read its details.", d ? poolText(d) : undefined);
}

// ---- storage from empty disks -----------------------------------------------------------------

const KINDS: Opt[] = [['zfs', 'ZFS pool'], ['lvmthin', 'LVM-thin pool'], ['directory', 'Folder (ext4 or xfs)'], ['lvm', 'LVM volume group']];
const GOOD: Record<string, string> = {
  zfs: 'For guest disks, with snapshots and replication to other nodes. Uses more memory.',
  lvmthin: 'For guest disks, with snapshots. Space is used only as it is written.',
  directory: 'For files: backups, ISOs, templates, and disks as files.',
  lvm: 'For guest disks. Simple and fast; space is taken in full.',
};

/** The empty disks and partitions of a node. The node reads its disks for this, which takes a few seconds. */
export const emptyDisks = (node: string) => opt<Row[]>(`/nodes/${node}/disks/list?type=unused&include-partitions=1`);

/** Make storage on an empty disk. `want`: what to start with, the empty disks when they are known, and what to do once it is made. */
export async function createOnDisk(node: string, want: { kind?: string; dev?: string; free?: Row[] | null; done?: () => void } = {}) {
  const free = want.free !== undefined ? want.free : await emptyDisks(node);
  if (!free) { await say("Can't set up a disk", `Couldn't read the disks of ${node}.`); return; }
  if (!free.length) { await say(`No empty disk on ${node}`, 'Every disk holds something. If one may be erased, wipe it first; it can be used here after that.'); return; }
  const label = (d: Row) => `${short(d.devpath)} · ${describe(d)}${d.parent ? ' · partition' : ''}`;
  const zfs = (v: Row) => v.kind === 'zfs';
  const chosen = (v: Row) => free.filter((_, i) => v['d' + i]);
  const draid = (v: Row) => zfs(v) && isDraid(v.raid);
  const n = (x: string) => (/^\d+$/.test(x) ? undefined : 'A whole number.');
  openForm({
    title: `Storage from an empty disk on ${node}`, ok: 'Create', long: true, done: want.done,
    warn: (v) => {
      const s = zfs(v) ? chosen(v).map((d) => Number(d.size)) : [], c = s.length ? capacity(v.raid, s, v.data, v.spares) : 0;
      const uneven = v.raid !== 'raid10' && s.length > 1 && Math.max(...s) > Math.min(...s) * 1.05;
      const safe = !zfs(v) ? '' : v.raid === 'single' ? ' If this disk fails, everything on it is lost.' : ' Keeps working when a disk fails.';
      return `${GOOD[v.kind] ?? ''}${safe}${c ? ` About ${size(c)} of space.` : ''}${uneven ? ' The disks differ in size; the smallest one decides how much of each is used.' : ''} The chosen ${zfs(v) ? 'disks are' : 'disk is'} erased.`;
    },
    fields: [
      { k: 'kind', label: 'Make a', type: 'select', options: KINDS, def: want.kind },
      { k: 'name', label: 'Name', req: true, check: (x, v) => storageName(x) ?? (zfs(v) ? poolName(x) : undefined) },
      { k: 'raid', label: 'Layout', type: 'select', wide: true, show: zfs, options: Object.entries(LAYOUTS).map(([k, l]): Opt => [k, l.label]), check: (x, v) => layoutError(x, chosen(v).length, v.data, v.spares) },
      ...free.map((d, i): Field => ({ k: 'd' + i, label: label(d), type: 'check', show: zfs, def: d.devpath === want.dev ? '1' : '' })),
      { k: 'device', label: 'Disk', type: 'select', wide: true, req: true, show: (v) => !zfs(v), options: free.map((d): Opt => [d.devpath, label(d)]), def: want.dev },
      { k: 'filesystem', label: 'File system', type: 'select', show: (v) => v.kind === 'directory', options: [['ext4', 'ext4'], ['xfs', 'xfs']], help: 'The folder will be /mnt/pve/ and the name' },
      { k: 'data', label: 'Data disks per group', type: 'number', show: draid, check: n, help: 'Empty: ZFS decides' },
      { k: 'spares', label: 'Spares', type: 'number', show: draid, check: n, help: 'Space kept free on all disks to take over from a failed one' },
      { k: 'compression', label: 'Compression', type: 'select', more: true, show: zfs, options: [['on', 'on (recommended)'], ['off', 'off'], ...['lz4', 'zstd', 'gzip', 'lzjb', 'zle'].map((x): Opt => [x, x])] },
      { k: 'ashift', label: 'Sector size (ashift)', type: 'number', more: true, show: zfs, def: '12', help: '12 means 4 KB and fits nearly every disk; it can\'t be changed later', check: (x) => (/^\d+$/.test(x) && +x >= 9 && +x <= 16 ? undefined : 'A whole number from 9 to 16.') },
      { k: 'add', label: 'Add it as storage for guests', type: 'check', def: '1', help: 'Otherwise it is only made on the node' },
    ],
    submit: (v) => write<string>('POST', `/nodes/${node}/disks/${v.kind}`, clean({
      name: v.name, add_storage: v.add ? 1 : 0,
      ...(zfs(v) ? { devices: chosen(v).map((d) => d.devpath).join(','), raidlevel: v.raid, compression: v.compression, ashift: v.ashift, 'draid-config': isDraid(v.raid) && v.data ? `data=${v.data},spares=${v.spares}` : '' }
        : { device: v.device, filesystem: v.filesystem }),
    })),
  });
}

// ---- taking it apart -----------------------------------------------------------------------------

const WORD = { zfs: 'ZFS pool', lvm: 'volume group', lvmthin: 'thin pool', directory: 'folder storage' };
/** Take storages off this node that Proxmox's own clean-up left: it misses thin pools of a removed volume group, and may miss folders or datasets inside. */
async function dropLeft(node: string, s: Stack, ids: string[]) {
  const failed: string[] = [];
  for (const id of ids) {
    const path = `/storage/${encodeURIComponent(id)}`;
    try {
      const c = (await get<Row[]>('/storage')).find((x) => x.storage === id);
      if (!c || !sitsOn(s, c) || (c.nodes && !String(c.nodes).split(',').includes(node))) continue;
      const all = nodes().map((n) => n.node!);
      if (!c.nodes && !all.includes(node)) throw new Error("couldn't read which nodes there are");
      const left = nodesLeft(c, node, all);
      await (left ? write('PUT', path, clean({ nodes: left.join(','), digest: c.digest })) : write('DELETE', path));
    } catch (e) { failed.push(`${id}: ${why(e)}`); }
  }
  if (failed.length) await say(`${s.name} is removed, but not all its storage entries`, `Take these out under Datacenter → Storage or the storage's own settings. ${failed.join(' · ')}`);
}

export async function removeStack(node: string, s: Stack) {
  const title = `Can't remove ${s.name}`;
  if (s.kind === 'lvm' && s.name === 'pve') { await say(title, 'Proxmox itself runs from this volume group.'); return; }
  if (s.kind === 'zfs' && s.name === 'rpool') { await say(title, 'Proxmox itself runs from this pool.'); return; }
  if (s.kind === 'lvm' && s.name.startsWith('ceph-')) { await say(title, 'It belongs to a Ceph OSD. Destroy the OSD instead, under Datacenter → Ceph.'); return; }
  const cfgs = await opt<Row[]>('/storage');
  if (!cfgs) { await say(title, "Couldn't read which storages use it."); return; }
  const on = cfgs.filter((c) => sitsOn(s, c) && (!c.nodes || String(c.nodes).split(',').includes(node)));
  const lists = await Promise.all(on.map((c) => opt<Row[]>(`/nodes/${node}/storage/${encodeURIComponent(c.storage)}/content`)));
  const unread = on.filter((_, i) => !lists[i]).map((c) => c.storage);
  const vols = [...new Map(lists.flatMap((l) => l ?? []).map((v) => [v.volid, v])).values()];
  const ids = new Set(vols.filter((v) => v.content === 'images' || v.content === 'rootdir').map((v) => String(v.vmid)));
  // Another node's guest can have the same storage name, but its disks are on that node.
  const using = allGuests().filter((g) => g.node === node && ids.has(String(g.vmid)));
  const names = (l: typeof using) => l.map((g) => g.name ?? g.vmid).join(', ');
  const live = using.filter((g) => ['on', 'paused'].includes(powerState(g))) /* a paused VM still has its disks open */;
  if (live.length) { await say(title, `${names(live)} ${live.length > 1 ? 'are' : 'is'} running from it. Move the disks elsewhere, or shut ${live.length > 1 ? 'them' : 'it'} down first.`); return; }
  const files = vols.filter((v) => v.content !== 'images' && v.content !== 'rootdir').length, disks = vols.length - files;
  const lost = [disks ? `${disks} guest disk${disks > 1 ? 's' : ''}${using.length ? ` (${names(using)})` : ''}` : '', files ? `${files} file${files > 1 ? 's' : ''} (backups, ISOs, templates)` : ''].filter(Boolean).join(' and ');
  const folder = s.kind === 'directory';
  let tidy = false;
  openForm({
    title: `Remove ${WORD[s.kind]} ${s.name} from ${node}`, long: true, ok: 'Remove', danger: () => true,
    warn: (v) => {
      const gone = folder && !v.wipe ? 'It is unmounted. The files stay on the disk until it is wiped' : `Everything on it is deleted for good${s.kind === 'lvm' ? ', with any thin pools in it' : ''}`;
      return `${gone}. ${unread.length ? `Couldn't read what is on ${unread.join(', ')}. ` : ''}${lost ? `It holds ${lost}.` : on.length ? (unread.length ? '' : 'Its storage is empty.') : 'No storage in Proxmox uses it, so check on the node what is on it.'}`;
    },
    fields: [
      ...(on.length ? [{ k: 'config', label: `Take ${on.map((c) => c.storage).join(', ')} out of the storage list for ${node}`, type: 'check' as const, def: '1' }] : []),
      { k: 'wipe', label: s.kind === 'lvmthin' ? 'Wipe the disks too, if nothing else is on them' : 'Wipe the disks too, so they can be used again', type: 'check' },
      { k: 'typed', label: `Type ${s.name} to confirm`, req: true, wide: true, check: (x) => (x.trim() === s.name ? undefined : 'That is not its name.') },
    ],
    // Proxmox takes no body with DELETE, so everything goes in the address
    submit: (v) => { tidy = !!v.config; return write<string>('DELETE', `/nodes/${node}/disks/${s.kind}/${encodeURIComponent(s.name)}?${new URLSearchParams(clean({ 'cleanup-config': v.config ? 1 : '', 'cleanup-disks': v.wipe ? 1 : '', 'volume-group': s.vg }) as Record<string, string>)}`); },
    done: () => { if (tidy) dropLeft(node, s, on.map((c) => c.storage)); },
  });
}
