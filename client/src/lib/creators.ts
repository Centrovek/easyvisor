// The "create" and "add" forms, one per kind of thing. Each is a FormSpec for
// the shared form dialog (lib/form.svelte.ts); pages open them with openForm.
import { get, opt, write } from './api';
import { nodes, guests } from './cluster.svelte';
import { openForm, ident, clean, type Opt, type Vals, type FormSpec } from './form.svelte';
import { rulesPath } from './firewall';
import { ruleFields, ruleValues, ruleParams } from './fwrules';
import { guardForm } from './fwguard';
import { ciDrive, buildUsb, buildPci, buildDev } from './guestoptions';
import { BACKUP_MODES } from './backupmodes';
import { usbFields, pciForm, pciCheck, directNote, devFields } from './passthrough';
import { audioFields, audioNote, rngFields, rngNote, shareForm, shareCheck } from './hardwareforms';
import { buildAudio, buildRng, buildShare } from './hardware';
import { need, needSome, rootOnly } from './rights.svelte';
import { poolField } from './poolfield';
import { freeDrive, imageFields, importDrive, reader, storeOpt } from './diskimages';

export const online = (): Opt[] => nodes().filter((n) => n.status === 'online').map((n) => [n.node!, n.node!]);
const firstNode = () => online()[0]?.[0] ?? '';
export const nextId = async () => String((await opt<number>('/cluster/nextid')) ?? '');
export const idCheck = (x: string) => (/^\d+$/.test(x) && +x >= 100 && +x < 1e9 ? undefined : 'A number from 100 up.');
export const num = (min: number, max = 1e9) => (x: string) => (/^\d+$/.test(x) && +x >= min && +x <= max ? undefined : `A whole number from ${min}${max < 1e9 ? ` to ${max}` : ''}.`);
const guestOpts = (kind?: 'qemu' | 'lxc'): Opt[] => guests().filter((g) => !kind || g.type === kind).map((g) => [String(g.vmid), `${g.name} (${g.vmid})`]);

/** Storages on a node that hold this content type, with free space. */
export async function storages(node: string, content: string): Promise<Opt[]> {
  if (!node) return [];
  const l = (await opt<any[]>(`/nodes/${node}/storage?content=${content}&enabled=1`)) ?? [];
  return l.filter((s) => s.active).map((s) => [s.storage, `${s.storage} · ${s.avail ? Math.round(s.avail / 1e9) + ' GB free' : s.type}`]);
}
export async function bridges(node: string): Promise<Opt[]> {
  if (!node) return [];
  const [n, vnets] = await Promise.all([opt<any[]>(`/nodes/${node}/network?type=any_bridge`), opt<any[]>('/cluster/sdn/vnets')]);
  // the node's list already includes SDN networks; label those, and list each once
  const vn = new Map((vnets ?? []).map((v) => [v.vnet, v.alias]));
  const out = new Map<string, string>();
  for (const b of n ?? []) out.set(b.iface, vn.has(b.iface) ? `${b.iface} (virtual network${vn.get(b.iface) ? ', ' + vn.get(b.iface) : ''})` : b.iface);
  for (const [k, a] of vn) if (!out.has(k)) out.set(k, `${k} (virtual network${a ? ', ' + a : ''})`);
  return [...out].sort((a, b) => Number(b[0].startsWith('vmbr')) - Number(a[0].startsWith('vmbr')) || a[0].localeCompare(b[0]));
}
/** The networks this user may put a guest on. Proxmox lists some that they may only look at. */
export const myBridges = async (node: string): Promise<Opt[]> => (needSome('SDN.Use') ? [] : bridges(node));
/** The choice to leave the network card out, which says so when no network can be used. */
export const noCard = (value: string): Opt => [value, needSome('SDN.Use') ? 'no network card, because you need SDN.Use on a network' : 'no network card'];
const NO_CARD = 'none';
export async function volumes(node: string, content: string): Promise<Opt[]> {
  const st = await storages(node, content);
  const lists = await Promise.all(st.map(([s]) => opt<any[]>(`/nodes/${node}/storage/${s}/content?content=${content}`)));
  return lists.flatMap((l) => (l ?? []).map((v) => [v.volid, v.volid.split('/').pop()!.replace(/^.*?:/, '')] as Opt));
}

// ---- guests ------------------------------------------------------------------

/** `image`: start from this disk image, on one of the nodes that can read it. */
export const createVm = (node?: string, image?: { volid: string; nodes: string[]; done?: () => void }) => {
  const r = reader();
  const fromImage = (v: Vals) => v.from === 'image';
  const img = imageFields(r, (v) => v.node, fromImage, image);
  const win = (v: Vals) => v.ostype.startsWith('win');
  const carded = (v: Vals) => v.bridge !== NO_CARD;
  const where = image ? online().filter(([n]) => image.nodes.includes(n)) : online();
  openForm({
    title: image ? `Create a VM from ${image.volid.split('/').pop()}` : 'Create VM',
    intro: image ? 'A new virtual machine whose disk is a copy of this image.' : 'A new virtual machine. Attach an installer ISO to boot from, or start from a disk image, then open its console.',
    ok: 'Create VM', long: true, done: image?.done,
    fields: [
      { k: 'name', label: 'Name', req: true, check: (x) => (/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(x) ? undefined : 'Letters, digits, - and . only.') },
      { k: 'node', label: 'Node', type: 'select', options: where, def: node ?? where[0]?.[0] ?? '' },
      { k: 'ostype', label: 'Operating system', type: 'select', options: [['l26', 'Linux'], ['win11', 'Windows 11 / Server 2022+'], ['win10', 'Windows 10 / older'], ['other', 'Other']] },
      { k: 'from', label: 'Disk', type: 'select', def: image ? 'image' : 'new', options: image ? [['image', 'a copy of a disk image']] : [['new', 'a new, empty one'], ['image', 'a copy of a disk image']] },
      img.image,
      { k: 'iso', label: 'Installer ISO', type: 'select', options: async (v) => [['', 'none'], ...(await volumes(v.node, 'iso'))] },
      { k: 'cores', label: 'CPU cores', def: '2', check: num(1, 512) },
      { k: 'memory', label: 'Memory', unit: 'MB', def: '2048', check: num(16) },
      { k: 'storage', label: 'Disk storage', type: 'select', req: true, options: async (v) => (await r.disks(v.node)).map(storeOpt) },
      { k: 'disk', label: 'Disk size', unit: 'GB', def: '32', show: (v) => !fromImage(v), check: num(1) },
      img.bus,
      { k: 'fw', label: 'Firmware', type: 'select', show: fromImage, options: [['seabios', 'BIOS'], ['ovmf', 'UEFI']], help: 'As the image expects; if it doesn’t start with one, try the other' },
      { k: 'bridge', label: 'Network', type: 'select', options: async (v) => [...(await myBridges(v.node)), noCard(NO_CARD)] },
      { k: 'start', label: 'Start it when created', type: 'check' },
      poolField(),
      { k: 'vmid', label: 'Guest ID', def: nextId, check: idCheck, more: true },
      { k: 'cpu', label: 'CPU type', type: 'select', options: [['x86-64-v2-AES', 'x86-64-v2-AES (migrates anywhere)'], ['host', 'host (fastest, same CPUs only)'], ['x86-64-v3', 'x86-64-v3']], more: true },
      img.fmt,
      { k: 'vlan', label: 'VLAN tag', placeholder: 'none', show: carded, check: num(1, 4094), more: true },
      { k: 'agent', label: 'QEMU guest agent', type: 'check', def: '1', help: 'Lets Proxmox see the IP and shut it down cleanly', more: true },
    ],
    warn: (v) => (fromImage(v) ? 'The disk gets the size of the image. Make it bigger on the VM’s Hardware page. An image made for Cloud-Init has no password until you add a Cloud-Init drive there, before the first start.' : undefined),
    submit: async (v) => {
      const disk = fromImage(v) ? `${v.bus}0` : 'scsi0';
      const cd = disk === 'ide0' ? 'ide1' : 'ide2';
      const uefi = fromImage(v) ? v.fw === 'ovmf' : win(v);
      return { node: v.node, upid: await write('POST', `/nodes/${v.node}/qemu`, clean({
        vmid: v.vmid, name: v.name, pool: v.pool, ostype: v.ostype, cores: v.cores, memory: v.memory, cpu: v.cpu,
        scsihw: 'virtio-scsi-single', [disk]: fromImage(v) ? importDrive(v) : `${v.storage}:${v.disk},iothread=1,discard=on`,
        net0: carded(v) ? `virtio,bridge=${v.bridge}${v.vlan ? ',tag=' + v.vlan : ''}` : undefined,
        [cd]: v.iso ? `${v.iso},media=cdrom` : undefined, boot: `order=${disk}${v.iso ? `;${cd}` : ''}${carded(v) ? ';net0' : ''}`,
        agent: v.agent ? 'enabled=1' : undefined, start: v.start ? 1 : undefined,
        // an image brings its own system, which Microsoft's Secure Boot keys could refuse
        ...(uefi ? { bios: 'ovmf', machine: 'q35', efidisk0: `${v.storage}:1,efitype=4m,pre-enrolled-keys=${fromImage(v) ? 0 : 1}` } : {}),
        ...(win(v) && uefi ? { tpmstate0: `${v.storage}:1,version=v2.0` } : {}),
      })) };
    },
  });
};

/** Copy a disk image into a VM that exists, as another disk. */
export const imageToVm = (image: { volid: string; nodes: string[]; done?: () => void }) => {
  const r = reader();
  const vms = guests().filter((g) => g.type === 'qemu' && !g.template && image.nodes.includes(g.node!));
  const nodeOf = (v: Vals) => vms.find((g) => String(g.vmid) === v.vmid)?.node ?? '';
  const img = imageFields(r, nodeOf, () => true, image);
  const file = image.volid.split('/').pop();
  openForm({
    title: `Add ${file} to a VM`,
    intro: `Copies the image to a new disk of the VM. ${file} stays where it is.`,
    ok: 'Add disk', long: true, done: image.done,
    fields: [
      { k: 'vmid', label: 'VM', type: 'select', req: true, options: vms.map((g) => [String(g.vmid), `${g.name} (${g.vmid})`]), help: 'VMs on a node that can read the file' },
      { k: 'storage', label: 'Disk storage', type: 'select', req: true, options: async (v) => (await r.disks(nodeOf(v))).map(storeOpt) },
      img.bus, img.fmt,
    ],
    submit: async (v) => {
      const node = nodeOf(v), base = `/nodes/${node}/qemu/${v.vmid}/config`;
      const cfg = await get<Record<string, any>>(base);
      const upid = await write<string>('POST', base, clean({ [freeDrive(cfg, v.bus)]: importDrive({ ...v, image: image.volid }), digest: cfg.digest }));
      return upid ? { node, upid } : undefined;
    },
  });
};

export const createCt = (node?: string) => openForm({
  title: 'Create container',
  intro: 'A new LXC container from a template. Get templates with “+ Template” on a node\'s Local storage page, or on a shared storage\'s Contents page.',
  ok: 'Create container',
  fields: [
    { k: 'hostname', label: 'Name', req: true, check: (x) => (/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(x) ? undefined : 'Letters, digits and - only.') },
    { k: 'node', label: 'Node', type: 'select', options: online, def: node ?? firstNode() },
    { k: 'template', label: 'Template', type: 'select', req: true, options: (v) => volumes(v.node, 'vztmpl'), wide: true },
    { k: 'cores', label: 'CPU cores', def: '1', check: num(1, 512) },
    { k: 'memory', label: 'Memory', unit: 'MB', def: '1024', check: num(16) },
    { k: 'storage', label: 'Disk storage', type: 'select', options: (v) => storages(v.node, 'rootdir') },
    { k: 'disk', label: 'Disk size', unit: 'GB', def: '8', check: num(1) },
    { k: 'bridge', label: 'Network', type: 'select', options: async (v) => [...(await myBridges(v.node)), noCard(NO_CARD)] },
    { k: 'ip', label: 'IP address', def: 'dhcp', show: (v) => v.bridge !== NO_CARD, help: 'dhcp, or like 192.0.2.10/24', check: (x) => (x === 'dhcp' || /^\d+\.\d+\.\d+\.\d+\/\d+$/.test(x) ? undefined : 'dhcp or an address/prefix.') },
    { k: 'gw', label: 'Gateway', show: (v) => v.bridge !== NO_CARD && v.ip !== 'dhcp', check: (x) => (/^\d+\.\d+\.\d+\.\d+$/.test(x) ? undefined : 'An IPv4 address.') },
    { k: 'password', label: 'Root password', type: 'password', help: 'Or a key below', check: (x) => (x.length >= 5 ? undefined : 'At least 5 characters.') },
    { k: 'keys', label: 'SSH public key', type: 'textarea', more: true },
    { k: 'start', label: 'Start it when created', type: 'check' },
    poolField(),
    { k: 'vmid', label: 'Guest ID', def: nextId, check: idCheck, more: true },
    { k: 'swap', label: 'Swap', unit: 'MB', def: '512', check: num(0), more: true },
    { k: 'vlan', label: 'VLAN tag', placeholder: 'none', show: (v) => v.bridge !== NO_CARD, check: num(1, 4094), more: true },
    { k: 'unpriv', label: 'Unprivileged (recommended)', type: 'check', def: '1', more: true },
    { k: 'nesting', label: 'Allow nesting (needed for Docker and systemd)', type: 'check', def: '1', more: true },
  ],
  submit: async (v) => {
    if (!v.password && !v.keys.trim()) throw new Error('Set a root password or an SSH key.');
    return { node: v.node, upid: await write('POST', `/nodes/${v.node}/lxc`, clean({
      vmid: v.vmid, hostname: v.hostname, pool: v.pool, ostemplate: v.template, cores: v.cores, memory: v.memory, swap: v.swap,
      rootfs: `${v.storage}:${v.disk}`, net0: v.bridge === NO_CARD ? undefined : `name=eth0,bridge=${v.bridge},ip=${v.ip}${v.gw && v.ip !== 'dhcp' ? ',gw=' + v.gw : ''}${v.vlan ? ',tag=' + v.vlan : ''}`,
      password: v.password, 'ssh-public-keys': v.keys.trim(), unprivileged: v.unpriv ? 1 : 0, features: v.nesting ? 'nesting=1' : undefined,
      start: v.start ? 1 : undefined,
    })) };
  },
});

/** Add a disk, network card, passed-through device or special drive to a VM or container. */
export const addDevice = (type: 'qemu' | 'lxc', node: string, vmid: number, cfg: Record<string, any>) => {
  const free = (p: string, max: number) => { for (let i = 0; i < max; i++) if (!((p + i) in cfg)) return p + i; return ''; };
  const ct = type === 'lxc';
  const is = (...k: string[]) => (v: Vals) => k.includes(v.kind);
  const pci = pciForm(node, cfg, undefined, is('pci'));
  const share = shareForm(node, cfg, '', is('share'));
  const hasCi = !!ciDrive(cfg);
  const r = reader();
  const img = imageFields(r, () => node, is('img'));
  // what each kind takes, as Proxmox checks it; ones the user can't add aren't offered
  const right = (p: string) => need(p, `/vms/${vmid}`);
  const no = (kind: string) => (kind === 'dev' ? rootOnly() : kind === 'net' ? right('VM.Config.Network') : kind === 'cd' ? right('VM.Config.CDROM') : kind === 'ci' ? right('VM.Config.Cloudinit') || right('VM.Config.CDROM')
    : ['usb', 'pci', 'audio', 'rng', 'serial'].includes(kind) ? right('VM.Config.HWType') : right('VM.Config.Disk'));
  const kinds: Opt[] = ct ? [['mp', 'Mount point (extra disk)'], ['net', 'Network card'], ['dev', 'Device of the node']]
    : [['disk', 'Disk'], ['img', 'Disk from an image file'], ['net', 'Network card'], ['cd', 'CD/DVD drive'], ['usb', 'USB device'], ['pci', 'PCI device (e.g. GPU)'], ['share', 'Shared folder of the node'], ...(hasCi ? [] : [['ci', 'Cloud-Init drive'] as Opt]),
      ...(cfg.efidisk0 ? [] : [['efi', 'EFI disk (UEFI settings)'] as Opt]), ...(cfg.tpmstate0 ? [] : [['tpm', 'TPM 2.0'] as Opt]), ...(cfg.audio0 ? [] : [['audio', 'Audio device'] as Opt]), ...(cfg.rng0 ? [] : [['rng', 'Random number generator'] as Opt]), ['serial', 'Serial port']];
  const mine = kinds.filter(([k]) => !no(k));
  openForm({
    title: `Add a device to ${cfg.name ?? cfg.hostname ?? vmid}`,
    intro: mine.length < kinds.length ? 'Only what your rights on this guest allow.' : undefined,
    ok: 'Add', long: true,
    fields: [
      { k: 'kind', label: 'Device', type: 'select', options: mine },
      { k: 'storage', label: 'Storage', type: 'select', show: is('disk', 'img', 'mp', 'ci', 'efi', 'tpm'), options: () => storages(node, ct ? 'rootdir' : 'images') },
      ...(ct ? [] : [img.image, img.bus, img.fmt]),
      { k: 'size', label: 'Size', unit: 'GB', def: '16', show: (v) => v.kind === 'disk' || v.kind === 'mp', check: num(1) },
      { k: 'path', label: 'Path in the container', def: '/data', show: (v) => v.kind === 'mp', check: (x) => (x.startsWith('/') ? undefined : 'An absolute path.') },
      { k: 'bridge', label: 'Network', type: 'select', req: true, show: (v) => v.kind === 'net', options: async () => { const l = await myBridges(node); return l.length ? l : [['', needSome('SDN.Use') || 'none available']]; } },
      { k: 'vlan', label: 'VLAN tag', placeholder: 'none', show: (v) => v.kind === 'net', check: num(1, 4094) },
      { k: 'iso', label: 'ISO', type: 'select', show: (v) => v.kind === 'cd', options: async () => [['none', 'empty drive'], ...(await volumes(node, 'iso'))] },
      { k: 'keys', label: 'Secure Boot, with Microsoft\'s keys', type: 'check', def: '1', show: is('efi') },
      ...(ct ? devFields(undefined, is('dev')) : [...usbFields(node, undefined, is('usb')), ...pci.fields, ...share.fields, ...audioFields(undefined, is('audio')), ...rngFields(undefined, is('rng'))]),
    ],
    warn: (v) => (v.kind === 'usb' ? directNote(v.usb) : v.kind === 'pci' ? pci.warn(v) : v.kind === 'share' ? share.warn(v) : v.kind === 'audio' ? audioNote(cfg, v) : v.kind === 'rng' ? rngNote(v)
      : v.kind === 'ci' ? 'For images made for Cloud-Init. The user, keys and addresses are set on the Hardware page afterwards.'
        : v.kind === 'efi' && cfg.bios !== 'ovmf' ? 'Only used with UEFI firmware, which this VM doesn\'t have on.'
          : v.kind === 'serial' ? 'For a text console. Cloud images often need one, with the display set to it.' : undefined),
    submit: async (v) => {
      const p: Record<string, string> = {};
      const slot = (name: string, max: number, what: string) => { const k = free(name, max); if (!k) throw new Error(`No free ${what} slot.`); return k; };
      if (v.kind === 'disk') { const k = free('scsi', 31); if (!k) throw new Error('No free disk slot.'); p[k] = `${v.storage}:${v.size},iothread=1,discard=on`; }
      else if (v.kind === 'img') p[freeDrive(cfg, v.bus)] = importDrive(v);
      else if (v.kind === 'mp') { const k = free('mp', 256); p[k] = `${v.storage}:${v.size},mp=${v.path}`; }
      else if (v.kind === 'cd') { const k = free('ide', 4); if (!k) throw new Error('No free IDE slot.'); p[k] = `${v.iso === 'none' ? 'none' : v.iso},media=cdrom`; }
      else if (v.kind === 'usb') p[slot('usb', /^(l26|win(8|10|11))$/.test(cfg.ostype ?? '') ? 14 : 5, 'USB')] = buildUsb('', v);
      else if (v.kind === 'pci') { pciCheck(cfg, v); p[slot('hostpci', 16, 'PCI')] = buildPci('', v); }
      else if (v.kind === 'share') { shareCheck(cfg, v); p[slot('virtiofs', 10, 'shared folder')] = buildShare('', v); }
      else if (v.kind === 'audio') p.audio0 = buildAudio('', v);
      else if (v.kind === 'rng') p.rng0 = buildRng('', v);
      else if (v.kind === 'dev') p[slot('dev', 256, 'device')] = buildDev(undefined, v);
      else if (v.kind === 'ci') p['ide2' in cfg ? slot('ide', 4, 'IDE') : 'ide2'] = `${v.storage}:cloudinit`;
      else if (v.kind === 'efi') p.efidisk0 = `${v.storage}:1,efitype=4m,pre-enrolled-keys=${v.keys ? 1 : 0}`;
      else if (v.kind === 'tpm') p.tpmstate0 = `${v.storage}:1,version=v2.0`;
      else if (v.kind === 'serial') p[slot('serial', 4, 'serial port')] = 'socket';
      else { const k = free('net', 32); p[k] = ct ? `name=eth${k.slice(3)},bridge=${v.bridge},ip=dhcp${v.vlan ? ',tag=' + v.vlan : ''}` : `virtio,bridge=${v.bridge}${v.vlan ? ',tag=' + v.vlan : ''}`; }
      // The free slot was picked from the page's copy; the digest stops it from replacing a device added since.
      if (cfg.digest) p.digest = cfg.digest;
      const r = await write(ct ? 'PUT' : 'POST', `/nodes/${node}/${type}/${vmid}/config`, p);
      return typeof r === 'string' ? { node, upid: r } : undefined;
    },
  });
};

// ---- firewall ----------------------------------------------------------------

/** A firewall rule for the cluster (base '/cluster/firewall'), a security group, a node or a guest ('/nodes/n/qemu/100/firewall'). `before` can stop the save by throwing; it gets the rule as it will be saved. With `from`, the form starts as a copy of that rule. */
export const addFwRule = async (base: string, where: string, before?: (v: Vals) => Promise<void>, from?: any) => {
  const fields = await ruleFields(base, from);
  openForm({
    title: from ? `Copy rule ${from.pos}${where ? ` · ${where}` : ''}` : `Add a firewall rule · ${where}`,
    intro: from && 'The copy becomes the first rule, so it is checked before the others. You can move it down afterwards.',
    ok: from ? 'Add copy' : 'Add rule',
    fields,
    submit: async (v) => {
      const x = ruleValues(v);
      await (before ? before(x) : guardForm(base, undefined, x));
      await write('POST', rulesPath(base), ruleParams(x));
    },
  });
};

// ---- tags -----------------------------------------------------------

export const addTag = () => openForm({
  title: 'Tag a guest', ok: 'Add tag',
  fields: [
    { k: 'vmid', label: 'Guest', type: 'select', options: () => guestOpts() },
    { k: 'tag', label: 'Tag', req: true, check: (x) => (/^[a-z0-9_][a-z0-9_.+-]*$/i.test(x) ? undefined : 'Letters, digits, _ . + - only.') },
  ],
  submit: async (v) => {
    const g = guests().find((x) => String(x.vmid) === v.vmid)!;
    const tags = [...new Set([...String(g.tags ?? '').split(/[;, ]/).filter(Boolean), v.tag])].join(';');
    await write('PUT', `/nodes/${g.node}/${g.type}/${g.vmid}/config`, { tags });
  },
});

// ---- HA -----------------------------------------------------------------------

export const addHa = () => openForm({
  title: 'Protect a guest with HA',
  intro: 'If its node fails, the guest is started on another node. Its disks must be on shared storage.',
  ok: 'Protect',
  fields: [
    { k: 'vmid', label: 'Guest', type: 'select', options: async () => { const have = new Set(((await opt<any[]>('/cluster/ha/resources')) ?? []).map((r) => r.sid.split(':')[1])); return guestOpts().filter(([id]) => !have.has(id)); } },
    { k: 'state', label: 'Keep it', type: 'select', options: [['started', 'running'], ['stopped', 'stopped'], ['ignored', 'as it is (HA watches only)']] },
    { k: 'max_restart', label: 'Restarts on the same node first', def: '1', check: num(0, 10), more: true },
    { k: 'max_relocate', label: 'Moves to another node', def: '1', check: num(0, 10), more: true },
    { k: 'comment', label: 'Note', more: true, wide: true },
  ],
  submit: async (v) => {
    const g = guests().find((x) => String(x.vmid) === v.vmid);
    await write('POST', '/cluster/ha/resources', clean({ sid: `${g?.type === 'lxc' ? 'ct' : 'vm'}:${v.vmid}`, state: v.state, max_restart: v.max_restart, max_relocate: v.max_relocate, comment: v.comment }));
  },
});

// ---- backups ----------------------------------------------------

export const addBackupJob = () => openForm({
  title: 'Add a backup schedule',
  fields: [
    { k: 'which', label: 'Back up', type: 'select', options: [['all', 'every guest'], ['some', 'chosen guests']] },
    { k: 'vmid', label: 'Guest IDs', show: (v) => v.which === 'some', req: true, placeholder: '100,101', check: (x) => (/^\d+(,\s*\d+)*$/.test(x) ? undefined : 'Guest IDs separated by commas.') },
    { k: 'storage', label: 'To', type: 'select', options: () => storages(firstNode(), 'backup') },
    { k: 'schedule', label: 'When', type: 'select', options: [['daily 02:00', 'Every day at 02:00'], ['sun 03:00', 'Sundays at 03:00'], ['mon..fri 22:00', 'Weekdays at 22:00'], ['*/6:00', 'Every 6 hours']] },
    { k: 'keep', label: 'Keep the last', unit: 'backups', def: '7', check: num(1, 999) },
    { k: 'mode', label: 'Mode', type: 'select', options: BACKUP_MODES, more: true },
    { k: 'comment', label: 'Note', more: true },
  ],
  submit: async (v) => {
    await write('POST', '/cluster/backup', clean({ all: v.which === 'all' ? 1 : undefined, vmid: v.which === 'some' ? v.vmid.replace(/\s/g, '') : '', storage: v.storage, schedule: v.schedule, mode: v.mode || 'snapshot', compress: 'zstd', 'prune-backups': `keep-last=${v.keep}`, enabled: 1, comment: v.comment }));
  },
});

export type { FormSpec, Vals };
export { get };
