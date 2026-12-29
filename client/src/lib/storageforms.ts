// Adding a storage of any kind Proxmox has, and changing one. The settings of
// each kind are in storagetypes.ts.
import { opt, write } from './api';
import { nodes } from './cluster.svelte';
import { openForm, clean, type Field, type Opt, type Vals } from './form.svelte';
import { size } from './format';
import { createOnDisk } from './diskforms';
import type { Spare } from './storageview';
import { KEEP, LOCAL, ORDER, TYPES, changes, holdsOf, newProps, readKeep, shown, storageName, uses, writeKeep, type Cfg, type Prop } from './storagetypes';

const online = (): Opt[] => nodes().filter((n) => n.status === 'online').map((n) => [n.node!, n.node!]);
const count = (x: string) => (/^\d+$/.test(x) ? undefined : 'A whole number, or empty.');
/** Fields of different kinds have the same names in the API, so each form field carries its kind. */
const key = (type: string, k: string) => `${type}:${k}`;
const own = (type: string, v: Vals): Vals => Object.fromEntries(Object.entries(v).filter(([k]) => k.startsWith(type + ':')).map(([k, x]) => [k.slice(type.length + 1), x]));

const keepFields = (show: (v: Vals) => boolean, now: Vals = {}): Field[] =>
  KEEP.map(([k, label], i) => ({ k, label, type: 'number', more: true, show, def: now[k] ?? '', check: count, unit: 'backups per guest', help: i ? undefined : 'Older ones are deleted after each backup. All empty keeps everything, unless the backup job says otherwise' }));

const propField = (type: string, p: Prop, def: string, show: Field['show'], fixedReq = p.req): Field =>
  ({ k: key(type, p.k), label: p.label, type: p.type, options: p.options, help: p.help, placeholder: p.placeholder, def, req: fixedReq, more: p.more, wide: p.wide, show, check: p.check ? (x) => p.check!(x.trim()) : undefined });

// ---- looking things up from a node ----------------------------------------------------------

const names = (l: any[] | null, pick: (x: any) => string | undefined): string[] => [...new Set((l ?? []).map(pick).filter((x): x is string => !!x))];
/** Fill in the field if there is one answer, and offer the list if there are more. */
const found = (k: string, l: string[], what: string) => {
  if (!l.length) throw new Error(`Found no ${what}. Check the address, or type it in yourself.`);
  return { set: l.length === 1 ? { [k]: l[0] } : undefined, hints: { [k]: l }, note: l.length === 1 ? `Found ${l[0]}` : `Found ${l.length}: pick one in the next field` };
};
const scan = async (node: string, what: string, q: Record<string, string>) => {
  const l = await opt<any[]>(`/nodes/${node}/scan/${what}?${new URLSearchParams(q)}`);
  if (!l) throw new Error(`${node} couldn't look there. Check the address, or type the rest in yourself.`);
  return l;
};
/** Which field gets a look-up button, for each kind. Backup Server is left out: its look-up would put the password in the node's web log. */
const LOOK: Record<string, { on: string; run: (v: Vals) => Promise<{ set?: Vals; hints?: Record<string, string[]>; note?: string }> }> = {
  nfs: { on: 'server', run: async (v) => found('nfs:export', names(await scan(v.node, 'nfs', { server: v['nfs:server'].trim() }), (x) => x.path), 'exports') },
  cifs: { on: 'server', run: async (v) => found('cifs:share', names(await scan(v.node, 'cifs', { server: v['cifs:server'].trim() }), (x) => x.share), 'shares open to guests') },
  iscsi: { on: 'portal', run: async (v) => found('iscsi:target', names(await scan(v.node, 'iscsi', { portal: v['iscsi:portal'].trim() }), (x) => x.target), 'targets') },
  zfs: { on: 'portal', run: async (v) => found('zfs:target', names(await scan(v.node, 'iscsi', { portal: v['zfs:portal'].trim() }), (x) => x.target), 'targets') },
  nvmeof: { on: 'portals', run: async (v) => found('nvmeof:subsysnqn', names(await scan(v.node, 'nvmeof', { portal: v['nvmeof:portals'].split(',')[0].trim() }), (x) => Object.values(x).map(String).find((s) => /^nqn\./i.test(s) && !/discovery$/.test(s))), 'subsystems') },
};

// ---- adding ----------------------------------------------------------------------------------

/** What the form starts with: a kind, what it is for, and values of fields by their key. */
export type Preset = { type?: string; content?: string; vals?: Vals; done?: () => void };
/** Add a storage. With `node`, only the kinds that live on a node, for that node. */
export function addStorage(node?: string, preset: Preset = {}) {
  const kinds = node ? LOCAL : ORDER;
  // Choices are asked for again at every keystroke, so each answer is kept while the form is open.
  const seen = new Map<string, Promise<any[] | null>>();
  const once = (path: string) => { if (!seen.has(path)) seen.set(path, opt<any[]>(path)); return seen.get(path)!; };
  const list = async (path: string, pick: (x: any) => string): Promise<Opt[]> => names(await once(path), pick).sort().map((x) => [x, x]);
  /** Choices for a field of one kind; nothing is looked up while another kind is chosen. */
  const only = (type: string, f: (v: Vals) => Promise<Opt[]>) => async (v: Vals) => (v.type === type && v.node ? f(v) : []);
  const is = (...t: string[]) => (v: Vals) => t.includes(v.type);
  const ext = (v: Vals) => v.ceph === 'other';
  const newVg = (v: Vals) => v.type === 'lvm' && v.vgfrom === 'lun';

  /** LUNs that an iSCSI or NVMe storage gives this node. */
  const luns = async (v: Vals): Promise<Opt[]> => {
    const st = ((await once('/storage')) ?? []).filter((s) => s.type === 'iscsi' || s.type === 'nvmeof');
    const l = await Promise.all(st.map((s) => once(`/nodes/${v.node}/storage/${encodeURIComponent(s.storage)}/content`)));
    return [...l.flatMap((x) => (x ?? []).map((d): Opt => [d.volid, `${d.volid} · ${size(d.size)}`])), ['type', 'type in its volume ID…']];
  };

  const special: Field[] = [
    { k: 'vgfrom', label: 'Volume group', type: 'select', show: is('lvm'), options: [['vg', 'one that exists'], ['lun', 'a new one on an iSCSI or NVMe disk']] },
    { k: 'vg', label: 'Name of the volume group', type: 'select', req: true, show: (v) => v.type === 'lvmthin' || (v.type === 'lvm' && !newVg(v)), options: async (v) => (v.node && is('lvm', 'lvmthin')(v) ? (await list(`/nodes/${v.node}/scan/lvm`, (x) => x.vg)).filter(([g]) => !g.startsWith('ceph-')) : []), help: "Ceph's own volume groups are left out" },
    { k: 'lun', label: 'Disk (LUN)', type: 'select', req: true, show: newVg, options: only('lvm', async (v) => (newVg(v) ? luns(v) : [])), help: 'Add the iSCSI or NVMe storage first' },
    { k: 'lunid', label: 'Volume ID', req: true, show: (v) => newVg(v) && v.lun === 'type', placeholder: 'san:0.0.0.scsi-3600…' },
    { k: 'newvg', label: 'Name for the volume group', req: true, show: newVg, check: storageName },
    { k: 'thinpool', label: 'Thin pool', type: 'select', req: true, show: is('lvmthin'), options: only('lvmthin', async (v) => (v.vg ? list(`/nodes/${v.node}/scan/lvmthin?vg=${encodeURIComponent(v.vg)}`, (x) => x.lv) : [])) },
    { k: 'zpool', label: 'Pool or dataset', type: 'select', req: true, show: is('zfspool'), options: only('zfspool', (v) => list(`/nodes/${v.node}/scan/zfs`, (x) => x.pool)) },
    { k: 'ceph', label: 'Ceph cluster', type: 'select', show: is('rbd', 'cephfs'), options: [['this', 'the one on these nodes'], ['other', 'another one']] },
    { k: 'pool', label: 'Pool', type: 'select', req: true, show: (v) => v.type === 'rbd' && !ext(v), options: only('rbd', (v) => list(`/nodes/${v.node}/ceph/pool`, (x) => x.pool_name ?? x.name)) },
    { k: 'poolname', label: 'Pool', req: true, show: (v) => v.type === 'rbd' && ext(v), placeholder: 'rbd' },
    { k: 'fs', label: 'File system', type: 'select', show: (v) => v.type === 'cephfs' && !ext(v), options: only('cephfs', (v) => list(`/nodes/${v.node}/ceph/fs`, (x) => x.name)) },
    { k: 'fsname', label: 'File system', show: (v) => v.type === 'cephfs' && ext(v), placeholder: 'the default one' },
  ];
  const settings = kinds.flatMap((t) => TYPES[t].props.map((p): Field => {
    const look = LOOK[t]?.on === p.k ? LOOK[t] : undefined;
    const show = (v: Vals) => v.type === t && !(p.external && !ext(v)) && !(p.k === 'shared' && newVg(v)) && !(p.k === 'lio_tpg' && v['zfs:iscsiprovider'] !== 'LIO') && !(p.k.startsWith('comstar') && v['zfs:iscsiprovider'] !== 'comstar');
    return { ...propField(t, p, p.def ?? '', show, p.req || p.k === 'lio_tpg'), btn: look && { label: 'Look up', run: look.run }, help: look ? p.help ?? 'Look up asks the node chosen above what is there' : p.help };
  }));

  const start: Vals = { ...preset.vals, ...(preset.type ? { type: preset.type } : {}), ...(preset.content ? { content: preset.content } : {}) };
  const setName = (c: string) => [c.includes('images') && 'Guest disks', c.includes('backup') && 'Backups', c.includes('iso') && 'ISOs and templates'].filter(Boolean).join(', ');
  /** The usual sets, and the one asked for if it isn't among them. */
  const forWhat = (type: string): Opt[] => {
    const l = uses(type), c = preset.content;
    return c && type === preset.type && !l.some(([x]) => x === c) ? [[c, setName(c)], ...l] : l;
  };
  openForm({
    title: node ? `Add storage on ${node}` : 'Add storage', ok: 'Add storage', done: preset.done,
    intro: node ? 'Uses something that is already set up on the node. To set up an empty disk, use Disks.' : undefined,
    warn: (v) => (newVg(v) ? 'Proxmox makes the volume group on the chosen disk, for all nodes together. Be sure no other machine uses that disk.' : TYPES[v.type]?.intro),
    fields: ([
      { k: 'type', label: 'Type', type: 'select', options: kinds.map((t): Opt => [t, TYPES[t].label]) },
      { k: 'storage', label: 'Name', req: true, check: storageName },
      ...(node ? [] : [{ k: 'node', label: 'Look on node', type: 'select' as const, options: online, show: (v: Vals) => !!LOOK[v.type] || !!TYPES[v.type]?.local || (is('rbd', 'cephfs')(v) && !ext(v)) }]),
      ...special.map((f): Field => (node ? { ...f, options: typeof f.options === 'function' ? (v) => (f.options as (v: Vals) => Opt[] | Promise<Opt[]>)({ ...v, node }) : f.options } : f)),
      ...settings,
      { k: 'content', label: 'Used for', type: 'select', show: (v) => v.type !== 'pbs' && v.type !== 'esxi', options: (v) => forWhat(v.type) },
      { k: 'enc', label: 'Encrypt backups', type: 'select', show: is('pbs'), options: [['', 'no'], ['autogen', 'with a new key'], ['own', 'with a key I have']] },
      { k: 'enckey', label: 'Encryption key', type: 'textarea', req: true, show: (v) => v.type === 'pbs' && v.enc === 'own', help: 'The contents of the key file' },
      ...(node ? [] : [
        { k: 'on', label: 'Nodes that can use it', type: 'select' as const, options: (v: Vals): Opt[] => (TYPES[v.type]?.local && !newVg(v) && !v['lvm:shared'] ? [['one', `only ${v.node}`], ['all', 'every node'], ['some', 'choose…']] : [['every', 'every node'], ['some', 'choose…']]) },
        ...nodes().map((n) => ({ k: 'n_' + n.node, label: n.node!, type: 'check' as const, def: '', show: (v: Vals) => v.on === 'some' })),
      ]),
      ...keepFields((v) => v.type === 'pbs' || String(v.content).includes('backup')),
    ] satisfies Field[] as Field[]).map((f) => (start[f.k] === undefined ? f : { ...f, def: start[f.k] })),
    submit: async (v) => {
      const t = v.type;
      const picked = nodes().map((n) => n.node!).filter((n) => v['n_' + n]);
      if (v.on === 'some' && !picked.length) throw new Error('Pick at least one node.');
      const lun = newVg(v);
      const r = await write<any>('POST', '/storage', clean({
        storage: v.storage, type: t, ...newProps(t, own(t, v)),
        vgname: lun ? v.newvg : v.vg, base: lun ? (v.lun === 'type' ? v.lunid?.trim() : v.lun) : '', ...(lun ? { shared: 1 } : {}),
        thinpool: v.thinpool, pool: v.zpool ?? v.pool ?? v.poolname ?? own(t, v).pool, 'fs-name': v.fs ?? v.fsname,
        content: t === 'pbs' ? 'backup' : t === 'esxi' ? 'import' : v.content,
        'encryption-key': v.enc === 'own' ? v.enckey?.trim() : v.enc,
        'prune-backups': writeKeep(v),
        nodes: node ?? (v.on === 'some' ? picked.join(',') : v.on === 'one' ? v.node : ''),
      }));
      const made = r?.config?.['encryption-key'];
      return v.enc === 'autogen' && made ? { show: String(made) } : undefined;
    },
  });
}

/** Make a storage of space on a node that none uses yet. */
export function useSpare(node: string, s: Spare, done?: () => void) {
  if (s.what === 'disk') return createOnDisk(node, { dev: s.path, done });
  const last = s.name.split('/').pop()!, storage = storageName(last) ? '' : last;
  const how: Record<Exclude<Spare['what'], 'disk'>, Preset> = {
    thin: { type: 'lvmthin', vals: { vg: s.of, thinpool: s.name } },
    zfs: { type: 'zfspool', vals: { zpool: s.name, 'zfspool:sparse': '1' } },
    vg: { type: 'lvm', vals: { vgfrom: 'vg', vg: s.name } },
    folder: { type: 'dir', content: 'backup', vals: { 'dir:path': s.path ?? '', 'dir:is_mountpoint': '1' } },
  };
  const p = how[s.what];
  addStorage(node, { ...p, vals: { ...p.vals, storage }, done });
}

// ---- changing one ------------------------------------------------------------------------------

const HOLDS: [string, string][] = [['images', 'VM disks'], ['rootdir', 'Container volumes'], ['iso', 'ISOs'], ['vztmpl', 'Templates'], ['backup', 'Backups'], ['snippets', 'Snippets'], ['import', 'Imports']];

export function editStorage(c: Cfg) {
  const t = String(c.type);
  const allNodes = nodes().map((n) => n.node!);
  // a node the storage names may be missing from the list just now; keep it
  const limited = c.nodes ? String(c.nodes).split(',') : [];
  const every = [...new Set([...allNodes, ...limited])];
  const content = String(c.content ?? '').split(',');
  const holds = HOLDS.filter(([k]) => holdsOf(t).includes(k) || content.includes(k));
  const mayBeEmpty = !!TYPES[t]?.none;
  const keep = readKeep(c['prune-backups']);
  // The Ceph on these nodes needs no address or key, so those show only for another cluster.
  const props = (TYPES[t]?.props ?? []).filter((p) => !p.fixed && !(p.external && !c.monhost));
  openForm({
    title: `Edit ${c.storage}`, ok: 'Save',
    fields: [
      { k: 'enabled', label: 'On (off hides it from all nodes, nothing is deleted)', type: 'check', def: c.disable ? '' : '1' },
      ...(holds.length > 1 || mayBeEmpty ? holds : []).map(([k, l]): Field => ({ k: 'c_' + k, label: `Holds ${l}`, type: 'check', def: content.includes(k) ? '1' : '' })),
      { k: 'allnodes', label: 'Every node can use it', type: 'check', def: c.nodes ? '' : '1' },
      ...every.map((n): Field => ({ k: 'n_' + n, label: n, type: 'check', def: !c.nodes || limited.includes(n) ? '1' : '', show: (v) => !v.allnodes })),
      ...props.map((p): Field => ({ ...propField(t, p, shown(p, c), undefined), ...(p.type === 'password' || p.k === 'keyring' ? { req: false, placeholder: 'unchanged' } : {}) })),
      ...(t === 'pbs' && !c['encryption-key'] ? [{ k: 'enc', label: 'Encrypt new backups', type: 'select' as const, more: true, options: [['', 'no'], ['autogen', 'with a new key']] as Opt[] }] : []),
      ...(holdsOf(t).includes('backup') ? keepFields((v) => t === 'pbs' || !!v.c_backup, keep) : []),
    ],
    submit: async (v) => {
      const picked = holds.map(([k]) => k).filter((k) => v['c_' + k]);
      const ct = holds.length > 1 || mayBeEmpty ? picked.join(',') || (mayBeEmpty ? 'none' : '') : String(c.content ?? '');
      if (!ct && holds.length > 1) throw new Error('Pick at least one thing it holds.');
      const ns = every.filter((n) => v['n_' + n]);
      if (!v.allnodes && !ns.length) throw new Error('Pick at least one node.');
      const { set, del } = changes(t, c, own(t, v));
      // the keep fields are left out of `v` while the storage holds no backups
      const was = writeKeep(keep), now = 'keep-last' in v ? writeKeep(v) : was;
      if (now !== was && !now) del.push('prune-backups');
      if (v.allnodes && c.nodes) del.push('nodes');
      const r = await write<any>('PUT', `/storage/${encodeURIComponent(c.storage)}`, {
        disable: v.enabled ? 0 : 1,
        ...clean({ content: ct, nodes: v.allnodes ? '' : ns.join(','), 'prune-backups': now !== was ? now : '', 'encryption-key': v.enc, delete: del.join(','), digest: c.digest }),
        ...set,
      });
      const made = r?.config?.['encryption-key'];
      return v.enc && made ? { show: String(made) } : undefined;
    },
  });
}
