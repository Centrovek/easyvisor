// What Proxmox lets each kind of storage hold, and the settings each one has.
// The add and edit forms (storageforms.ts) are both built from this list. Pure,
// so it can be tested.
import { clean, type Opt, type Vals } from './form.svelte';

export type Cfg = Record<string, any>;
export type Prop = {
  /** The name in Proxmox's API. */ k: string;
  label: string;
  type?: 'text' | 'number' | 'password' | 'check' | 'select' | 'textarea';
  options?: Opt[];
  help?: string;
  placeholder?: string;
  def?: string;
  req?: boolean;
  /** Can't be changed later. */ fixed?: boolean;
  /** Only for reaching a Ceph cluster other than this one. */ external?: boolean;
  /** Under "More options". */ more?: boolean;
  wide?: boolean;
  check?: (x: string) => string | undefined;
};
export type TypeInfo = {
  label: string;
  /** What it can hold. */ holds: string[];
  /** Lives on one node, so it's added for one node unless asked otherwise. */ local?: boolean;
  /** Can also hold nothing itself, as the base for an LVM storage. */ none?: boolean;
  intro?: string;
  props: Prop[];
};

const FILES = ['images', 'rootdir', 'iso', 'vztmpl', 'backup', 'snippets', 'import'];
const GUESTS = ['images', 'rootdir'];

const path = (x: string) => (/^\/\S/.test(x) ? undefined : 'A full path, starting with /.');
const block = (x: string) => (/^\d+[kKmM]?$/.test(x) ? undefined : 'A size like 16k.');
const whole = (min: number, max: number) => (x: string) => (/^-?\d+$/.test(x) && +x >= min && +x <= max ? undefined : `A whole number from ${min} to ${max}.`);
const target = (x: string) => (/^(iqn\.|eui\.|naa\.)\S+$/i.test(x) ? undefined : 'A target name, like iqn.2003-01.org.example:disk1.');

const prealloc: Prop = { k: 'preallocation', label: 'Reserve space for raw and qcow2 disks', type: 'select', more: true, options: [['', 'default (metadata)'], ['off', 'off'], ['metadata', 'metadata'], ['falloc', 'reserve it (falloc)'], ['full', 'write it all (full)']] };
const chain = (where = ''): Prop => ({ k: 'snapshot-as-volume-chain', label: 'Snapshots as a chain of volumes', type: 'check', more: true, help: `For qcow2 VM disks made from now on; needs Proxmox VE 9${where}` });
const mounted: Prop = { k: 'is_mountpoint', label: 'Only use it while a disk is mounted there', type: 'check', more: true, help: 'Otherwise a missing disk makes Proxmox write to the system disk' };
const ceph = (keyring: string): Prop[] => [
  { k: 'monhost', label: 'Monitors', req: true, external: true, wide: true, placeholder: '10.0.0.1 10.0.0.2 10.0.0.3' },
  { k: 'username', label: 'Ceph user', external: true, placeholder: 'admin' },
  { k: 'keyring', label: keyring, type: 'textarea', external: true, wide: true },
];

export const TYPES: Record<string, TypeInfo> = {
  dir: { label: 'Folder', holds: FILES, props: [
    { k: 'path', label: 'Folder', req: true, fixed: true, placeholder: '/mnt/data', check: path },
    { k: 'shared', label: 'The folder is shared storage (same data on every node)', type: 'check' },
    mounted, prealloc, chain(' and is a preview there'),
  ] },
  btrfs: { label: 'Btrfs folder', local: true, holds: FILES, props: [
    { k: 'path', label: 'Folder on a Btrfs file system', req: true, fixed: true, placeholder: '/mnt/btrfs', check: path },
    mounted, { k: 'nocow', label: 'Turn copy-on-write off for its files', type: 'check', more: true, help: 'Faster for disks, but without checksums' },
  ] },
  lvm: { label: 'LVM volume group', local: true, holds: GUESTS, props: [
    { k: 'shared', label: 'Every node sees this same disk (a SAN)', type: 'check' },
    { k: 'saferemove', label: 'Overwrite deleted disks with zeros', type: 'check', more: true, help: 'Slow, but the next disk can\'t read old data' },
    chain(),
  ] },
  lvmthin: { label: 'LVM-thin pool', local: true, holds: GUESTS, props: [] },
  zfspool: { label: 'ZFS pool', local: true, holds: GUESTS, props: [
    { k: 'sparse', label: 'Use space only as it is written (thin)', type: 'check' },
    { k: 'blocksize', label: 'Block size for VM disks', more: true, placeholder: '16k', check: block },
  ] },
  nfs: { label: 'NFS share', holds: FILES, props: [
    { k: 'server', label: 'Server', req: true, fixed: true, placeholder: 'address or name' },
    { k: 'export', label: 'Export path', req: true, fixed: true, placeholder: '/srv/share', check: path },
    { k: 'options', label: 'Mount options', more: true, placeholder: 'vers=4.2' }, prealloc, chain(' and is a preview there'),
  ] },
  cifs: { label: 'SMB/CIFS share', holds: FILES, props: [
    { k: 'server', label: 'Server', req: true, fixed: true, placeholder: 'address or name' },
    { k: 'share', label: 'Share name', req: true, fixed: true },
    { k: 'username', label: 'User', placeholder: 'guest, if empty' }, { k: 'password', label: 'Password', type: 'password' },
    { k: 'domain', label: 'Domain', more: true }, { k: 'subdir', label: 'Folder inside the share', more: true, fixed: true, placeholder: '/proxmox', check: path },
    { k: 'smbversion', label: 'SMB version', type: 'select', more: true, options: [['', 'default (agree with the server)'], ['3.11', '3.11'], ['3.0', '3.0'], ['3', '3'], ['2.1', '2.1'], ['2.0', '2.0']] },
    { k: 'options', label: 'Mount options', more: true }, prealloc, chain(' and is a preview there'),
  ] },
  pbs: { label: 'Proxmox Backup Server', holds: ['backup'], props: [
    { k: 'server', label: 'Server', req: true, fixed: true, placeholder: 'address or name' },
    { k: 'datastore', label: 'Datastore', req: true, fixed: true },
    { k: 'username', label: 'User', req: true, placeholder: 'backup@pbs' }, { k: 'password', label: 'Password or token secret', type: 'password' },
    { k: 'fingerprint', label: 'Server fingerprint', wide: true, help: 'From the Backup Server dashboard; needed for a self-signed certificate' },
    { k: 'namespace', label: 'Namespace', more: true }, { k: 'port', label: 'Port', type: 'number', more: true, placeholder: '8007', check: whole(1, 65535) },
  ] },
  rbd: { label: 'Ceph RBD', holds: GUESTS, props: [
    ...ceph('Keyring file contents'),
    { k: 'krbd', label: 'Kernel RBD (krbd) for containers and faster VM disks', type: 'check', more: true },
    { k: 'namespace', label: 'Namespace', more: true }, { k: 'data-pool', label: 'Data pool (erasure coded)', more: true, fixed: true },
  ] },
  cephfs: { label: 'CephFS', holds: ['iso', 'vztmpl', 'backup', 'snippets', 'import'], props: [
    ...ceph('Secret key'),
    { k: 'subdir', label: 'Folder inside CephFS', more: true, fixed: true, placeholder: '/proxmox', check: path },
    { k: 'fuse', label: 'Mount with FUSE instead of the kernel', type: 'check', more: true },
  ] },
  iscsi: { label: 'iSCSI', holds: ['images'], none: true, intro: 'Gives nodes a SAN\'s disks (LUNs). To split a LUN into many guest disks, add this first and then an LVM storage on it.', props: [
    { k: 'portal', label: 'Portal', req: true, fixed: true, placeholder: '10.0.0.5 or 10.0.0.5:3260' },
    { k: 'target', label: 'Target', req: true, fixed: true, wide: true, check: target },
    { k: 'managed-multipath', label: 'Combine several paths to the same LUN', type: 'check', more: true, help: 'Proxmox sets up multipath on every node; needs Proxmox VE 9.3' },
  ] },
  nvmeof: { label: 'NVMe over TCP', holds: ['images'], none: true, intro: 'Needs Proxmox VE 9.3 on every node, and nvme-cli. The connection has no password or encryption, so use a network only trusted machines reach.', props: [
    { k: 'portals', label: 'Portals', req: true, wide: true, placeholder: '10.0.0.5, 10.0.0.6', help: 'One address per path, with commas between; port 4420 unless you add one' },
    { k: 'subsysnqn', label: 'Subsystem', req: true, fixed: true, wide: true, check: (x) => (/^nqn\.\S+$/i.test(x) ? undefined : 'A subsystem name, starting with nqn.') },
    { k: 'fast-io-fail-tmo', label: 'Wait for a lost path', type: 'number', more: true, placeholder: '120', help: 'Seconds before disk access fails; -1 waits for ever', check: whole(-1, 1e9) },
  ] },
  zfs: { label: 'ZFS over iSCSI', holds: ['images'], intro: 'A storage server with ZFS that makes one LUN per disk. Each node needs SSH access to it, with the key in /etc/pve/priv/zfs/<address>_id_rsa.', props: [
    { k: 'portal', label: 'Portal', req: true, fixed: true, placeholder: '10.0.0.5' },
    { k: 'pool', label: 'ZFS pool on the server', req: true, fixed: true, placeholder: 'tank' },
    { k: 'target', label: 'Target', req: true, fixed: true, wide: true, check: target },
    { k: 'iscsiprovider', label: 'iSCSI software on the server', type: 'select', req: true, fixed: true, options: [['LIO', 'LIO (Linux)'], ['iet', 'IET (Linux)'], ['istgt', 'istgt (FreeBSD)'], ['comstar', 'Comstar (Solaris)']] },
    { k: 'lio_tpg', label: 'LIO target portal group', placeholder: 'tpg1', help: 'Only for LIO, which needs it' },
    { k: 'blocksize', label: 'Block size', fixed: true, def: '4k', req: true, check: block },
    { k: 'sparse', label: 'Use space only as it is written (thin)', type: 'check' },
    { k: 'nowritecache', label: 'Turn the write cache off', type: 'check', more: true },
    { k: 'comstar_tg', label: 'Comstar target group', more: true }, { k: 'comstar_hg', label: 'Comstar host group', more: true },
  ] },
  esxi: { label: 'VMware ESXi (to import VMs)', holds: ['import'], intro: 'Lists the VMs of an ESXi host on this storage\'s Contents page, to import them. Nothing is stored there. vCenter works too, but is much slower.', props: [
    { k: 'server', label: 'Server', req: true, fixed: true, placeholder: 'address or name' },
    { k: 'username', label: 'User', req: true, fixed: true, placeholder: 'root' }, { k: 'password', label: 'Password', type: 'password', req: true },
    { k: 'skip-cert-verification', label: 'Accept a self-signed certificate', type: 'check' },
  ] },
};
/** The kinds in the order people are likely to want them. */
export const ORDER = ['nfs', 'cifs', 'pbs', 'dir', 'rbd', 'cephfs', 'zfspool', 'lvmthin', 'lvm', 'btrfs', 'iscsi', 'nvmeof', 'zfs', 'esxi'];
export const LOCAL = ['dir', 'zfspool', 'lvmthin', 'lvm', 'btrfs'];
export const holdsOf = (type: string) => TYPES[type]?.holds ?? (type === 'iscsidirect' ? ['images'] : FILES);

/** What a new storage can be used for, in a few sensible sets. */
export function uses(type: string): Opt[] {
  const holds = holdsOf(type);
  const all: Opt[] = [['images,rootdir', 'Guest disks'], ['images', 'VM disks only'], ['rootdir', 'Containers only'], ['backup', 'Backups'], ['iso,vztmpl', 'ISOs and templates'], ['images,rootdir,backup,iso,vztmpl,snippets', 'Everything']];
  if (type === 'esxi') return [['import', 'Importing VMs']];
  if (TYPES[type]?.none) return [['none', 'A base for LVM (recommended)'], ['images', 'Each LUN as one VM disk']];
  // without guest disks, "everything" is what is left
  if (!holds.includes('images')) return [['backup', 'Backups'], ['iso,vztmpl', 'ISOs and templates'], ['backup,iso,vztmpl,snippets', 'Everything']].filter(([c]) => c.split(',').every((x) => holds.includes(x))) as Opt[];
  return all.filter(([c]) => c.split(',').every((x) => holds.includes(x)) && (holds.includes('iso') ? c !== 'images' && c !== 'rootdir' : true));
}

/** A storage or pool name Proxmox takes. */
export const storageName = (x: string) => (/^[a-z][a-z0-9_.-]*[a-z0-9]$/i.test(x) ? undefined : 'At least 2 letters, digits, - _ or ., starting with a letter and ending in a letter or digit.');

// ---- how many backups to keep ----------------------------------------------------------

export const KEEP: [string, string][] = [['keep-last', 'Keep the last'], ['keep-hourly', 'Keep hourly'], ['keep-daily', 'Keep daily'], ['keep-weekly', 'Keep weekly'], ['keep-monthly', 'Keep monthly'], ['keep-yearly', 'Keep yearly']];
export function readKeep(x: unknown): Vals {
  const o = x && typeof x === 'object' ? (x as Vals) : Object.fromEntries(String(x ?? '').split(',').map((p) => p.trim().split('=')));
  return Object.fromEntries(KEEP.map(([k]) => [k, o[k] && String(o[k]) !== '0' ? String(o[k]) : '']));
}
export const writeKeep = (v: Vals) => KEEP.filter(([k]) => v[k] && v[k] !== '0').map(([k]) => `${k}=${v[k]}`).join(',');

// ---- from the form's values to the API ------------------------------------------------------

/** Parameters for a new storage's own settings. */
export const newProps = (type: string, v: Vals) => clean(Object.fromEntries((TYPES[type]?.props ?? []).map((p) => [p.k, p.type === 'check' ? (v[p.k] ? 1 : '') : p.type === 'password' ? v[p.k] : (v[p.k] ?? '').trim()])));

const on = (x: unknown) => !!x && !['0', 'no', 'false', 'off'].includes(String(x));
/** What to show in the edit form for a setting. */
export const shown = (p: Prop, c: Cfg) => (p.type === 'check' ? (on(c[p.k]) ? '1' : '') : p.type === 'password' || p.k === 'keyring' ? '' : String(c[p.k] ?? ''));
/** Only what changed: values to set, and settings to go back to their default. Passwords and keys left empty stay as they are. */
export function changes(type: string, c: Cfg, v: Vals): { set: Record<string, string | number>; del: string[] } {
  const set: Record<string, string | number> = {}, del: string[] = [];
  for (const p of TYPES[type]?.props ?? []) {
    if (p.fixed || v[p.k] === undefined) continue;
    const now = p.type === 'password' ? v[p.k] : v[p.k].trim(), was = shown(p, c);
    if (now === was) continue;
    if (p.type === 'check') set[p.k] = now ? 1 : 0;
    else if (now) set[p.k] = now;
    else del.push(p.k);
  }
  return { set, del };
}
