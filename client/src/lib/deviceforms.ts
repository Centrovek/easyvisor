// The forms that edit a guest's existing disks, CD drives, network cards and
// DNS. What they write is built in devices.ts. Proxmox applies what it can to
// a running guest and keeps the rest until a restart (see pending.ts).
import { bridges, volumes } from './creators';
import { putCfg, num, type G } from './editors';
import { openForm, clean, type Field, type Opt, type Vals } from './form.svelte';
import { need } from './rights.svelte';
import { parse, prop, flag, bus, busHas, vmNic, ipMode, isBind, macCheck, ipCheck, mountOptionsCheck, MOUNT_OPTIONS, buildDisk, buildCd, buildVmNic, buildCtNic, buildMount } from './devices';

const on = (b: boolean) => (b ? '1' : '');
const who = (g: G) => g.name ?? String(g.vmid);
/** Keep the current value in a list that may not have it (its storage is offline, say), so opening the form never changes it. */
const keep = (o: Opt[], cur: string, name = cur): Opt[] => (o.some(([x]) => x === cur) ? o : [[cur, name], ...o]);
/** Save one device if it changed. The digest makes Proxmox refuse if someone else changed the guest meanwhile. */
const save = async (g: G, cfg: any, key: string, value: string) => (value === String(cfg[key]) ? undefined : putCfg(g, clean({ [key]: value, digest: cfg.digest })));
const above0 = (x: string) => (/^\d+(\.\d+)?$/.test(x) && +x > 0 ? undefined : 'A number above 0, or empty for no limit.');

export const editDisk = (g: G, cfg: any, key: string) => {
  const p = parse(cfg[key]);
  const limit = (k: string, label: string, unit: string): Field => ({
    k, label, unit, def: prop(p, k), placeholder: 'no limit', more: true,
    check: (x, v) => (k.startsWith('iops') ? num(1) : above0)(x) ?? (k.endsWith('_max') && !(+x >= +(v[k.slice(0, -4)] || Infinity)) ? "Set the limit first; the burst can't be below it." : undefined),
  });
  openForm({
    title: `Edit disk ${key} of ${who(g)}`, ok: 'Save',
    intro: prop(p, '') || prop(p, 'file'),
    fields: [
      { k: 'cache', label: 'Cache', type: 'select', def: prop(p, 'cache'), options: keep([['', 'default (no cache)'], ['none', 'no cache'], ['writethrough', 'write through'], ['directsync', 'direct sync'], ['writeback', 'write back (faster, less safe)'], ['unsafe', 'write back, unsafe']], prop(p, 'cache')) },
      { k: 'discard', label: 'Discard', type: 'check', def: on(flag(p, 'discard')), help: 'Gives space back to the storage when files are deleted' },
      ...(busHas.ssd(key) ? [{ k: 'ssd', label: 'Show it as an SSD', type: 'check' as const, def: on(flag(p, 'ssd')) }] : []),
      ...(busHas.iothread(key) ? [{ k: 'iothread', label: 'IO thread', type: 'check' as const, def: on(flag(p, 'iothread')), help: bus(key) === 'scsi' && cfg.scsihw !== 'virtio-scsi-single' ? 'Needs the VirtIO SCSI single controller, which this VM doesn\'t use' : 'Gives the disk its own thread' }] : []),
      { k: 'backup', label: 'Include it in backups', type: 'check', def: on(flag(p, 'backup', true)) },
      ...(busHas.ro(key) ? [{ k: 'ro', label: 'Read-only', type: 'check' as const, def: on(flag(p, 'ro')), more: true }] : []),
      { k: 'replicate', label: 'Include it in replication', type: 'check', def: on(flag(p, 'replicate', true)), more: true },
      { k: 'aio', label: 'Async IO', type: 'select', def: prop(p, 'aio'), more: true, options: keep([['', 'default'], ['io_uring', 'io_uring'], ['native', 'native'], ['threads', 'threads']], prop(p, 'aio')),
        check: (x, v) => (x === 'native' && ['writeback', 'writethrough', 'unsafe'].includes(v.cache) ? 'Native needs a cache setting of none or direct sync.' : undefined) },
      limit('mbps_rd', 'Read limit', 'MB/s'), limit('mbps_wr', 'Write limit', 'MB/s'), limit('iops_rd', 'Read limit', 'ops/s'), limit('iops_wr', 'Write limit', 'ops/s'),
      limit('mbps_rd_max', 'Read burst', 'MB/s'), limit('mbps_wr_max', 'Write burst', 'MB/s'), limit('iops_rd_max', 'Read burst', 'ops/s'), limit('iops_wr_max', 'Write burst', 'ops/s'),
    ],
    submit: (v) => save(g, cfg, key, buildDisk(key, cfg[key], v)),
  });
};

export const editCd = (g: G, cfg: any, key: string) => {
  const p = parse(cfg[key]);
  const cur = prop(p, '') || prop(p, 'file');
  openForm({
    title: `CD/DVD drive ${key} of ${who(g)}`, ok: 'Save',
    fields: [{ k: 'iso', label: 'Disc', type: 'select', wide: true, def: cur, options: async () => keep([['none', 'empty drive'], ...(cur === 'cdrom' || !need('Sys.Console', '/') ? [['cdrom', 'the node\'s own CD/DVD drive'] as Opt] : []), ...(await volumes(g.node, 'iso'))], cur, cur.split('/').pop()) }],
    submit: (v) => save(g, cfg, key, buildCd(cfg[key], v.iso)),
  });
};

/** Fields a VM's and a container's network card share. */
const nicFields = (g: G, p: ReturnType<typeof parse>, mac: string) => {
  const bridge = prop(p, 'bridge');
  return {
    bridge: { k: 'bridge', label: 'Network', type: 'select', def: bridge, options: async () => keep(await bridges(g.node), bridge, bridge || 'no bridge') },
    vlan: { k: 'vlan', label: 'VLAN tag', placeholder: 'none', def: prop(p, 'tag'), check: num(1, 4094) },
    link: { k: 'link_down', label: 'Disconnected (like pulling the cable)', type: 'check', def: on(flag(p, 'link_down')) },
    firewall: { k: 'firewall', label: 'Use the firewall on this card', type: 'check', def: on(flag(p, 'firewall')) },
    mac: { k: 'mac', label: 'MAC address', def: mac, help: 'Empty makes a new one', check: macCheck, more: true },
    rate: { k: 'rate', label: 'Speed limit', unit: 'MB/s', def: prop(p, 'rate'), placeholder: 'no limit', check: above0, more: true },
  } satisfies Record<string, Field>;
};

export const editVmNic = (g: G, cfg: any, key: string) => {
  const { p, model, mac } = vmNic(cfg[key]);
  const f = nicFields(g, p, mac);
  const virtio = (v: Vals) => v.model === 'virtio';
  openForm({
    title: `Edit network card ${key} of ${who(g)}`, ok: 'Save',
    fields: [
      f.bridge, f.vlan,
      { k: 'model', label: 'Model', type: 'select', def: model, options: keep([['virtio', 'VirtIO (fastest)'], ['e1000', 'Intel E1000'], ['e1000e', 'Intel E1000E'], ['rtl8139', 'Realtek RTL8139'], ['vmxnet3', 'VMware vmxnet3']], model) },
      f.link, f.firewall, f.mac, f.rate,
      { k: 'mtu', label: 'MTU', def: prop(p, 'mtu'), placeholder: 'default', help: '1 uses the bridge\'s', show: virtio, check: (x) => (x === '1' ? undefined : num(576, 65520)(x)), more: true },
      { k: 'queues', label: 'Queues', def: prop(p, 'queues'), placeholder: '1', help: 'At most the number of CPU cores', show: virtio, check: num(1, 64), more: true },
    ],
    submit: (v) => save(g, cfg, key, buildVmNic(cfg[key], v)),
  });
};

export const editCtNic = (g: G, cfg: any, key: string) => {
  const p = parse(cfg[key]);
  const f = nicFields(g, p, prop(p, 'hwaddr'));
  const m4 = ipMode(prop(p, 'ip')), m6 = ipMode(prop(p, 'ip6'));
  const fixed = (k: 'ip' | 'ip6', m: string) => (m === 'static' ? prop(p, k) : '');
  const others = Object.entries(cfg).filter(([k]) => /^net\d+$/.test(k) && k !== key).map(([, v]) => prop(parse(v), 'name'));
  openForm({
    title: `Edit network card ${key} of ${who(g)}`, ok: 'Save',
    fields: [
      { k: 'name', label: 'Name in the container', def: prop(p, 'name'), req: true, check: (x) => (others.includes(x) ? 'Another card has this name.' : /^[A-Za-z][A-Za-z0-9_.-]{1,14}$/.test(x) ? undefined : 'Up to 15 letters, digits, - _ . only.') },
      f.bridge,
      { k: 'mode4', label: 'IPv4', type: 'select', def: m4, options: [['dhcp', 'automatic (DHCP)'], ['static', 'fixed address'], ['none', 'none']] },
      { k: 'mode6', label: 'IPv6', type: 'select', def: m6, options: [['none', 'none'], ['auto', 'automatic (SLAAC)'], ['dhcp', 'automatic (DHCPv6)'], ['static', 'fixed address']] },
      { k: 'ip', label: 'IPv4 address', def: fixed('ip', m4), req: true, placeholder: '192.0.2.10/24', show: (v) => v.mode4 === 'static', check: ipCheck.ip },
      { k: 'gw', label: 'IPv4 gateway', def: prop(p, 'gw'), show: (v) => v.mode4 === 'static', check: ipCheck.gw },
      { k: 'ip6', label: 'IPv6 address', def: fixed('ip6', m6), req: true, placeholder: '2001:db8::10/64', show: (v) => v.mode6 === 'static', check: ipCheck.ip6 },
      { k: 'gw6', label: 'IPv6 gateway', def: prop(p, 'gw6'), show: (v) => v.mode6 === 'static', check: ipCheck.gw6 },
      f.vlan, f.link, f.firewall, f.mac, f.rate,
      { k: 'mtu', label: 'MTU', def: prop(p, 'mtu'), placeholder: 'same as the bridge', check: num(576, 65535), more: true },
      { k: 'hostmanaged', label: 'Let the node set the addresses', type: 'check', def: on(flag(p, 'host-managed')), help: 'For containers without their own network setup', more: true },
    ],
    submit: (v) => save(g, cfg, key, buildCtNic(cfg[key], v)),
  });
};

export const editDns = (g: G, cfg: any) => openForm({
  title: `DNS of ${who(g)}`, ok: 'Save', intro: 'Empty uses the node\'s settings.',
  fields: [
    { k: 'nameserver', label: 'DNS servers', def: cfg.nameserver ?? '', placeholder: 'from the node', check: ipCheck.list },
    { k: 'searchdomain', label: 'Search domain', def: cfg.searchdomain ?? '', placeholder: 'from the node' },
  ],
  submit: (v) => {
    const o: Record<string, string> = { nameserver: v.nameserver.split(/[\s,;]+/).filter(Boolean).join(' '), searchdomain: v.searchdomain.trim() };
    const del = Object.keys(o).filter((k) => !o[k] && cfg[k] !== undefined);
    const p = clean({ ...o, delete: del.join(',') });
    return Object.keys(p).length ? putCfg(g, { ...p, ...clean({ digest: cfg.digest }) }) : Promise.resolve();
  },
});

export const editMount = (g: G, cfg: any, key: string) => {
  const p = parse(cfg[key]);
  const root = key === 'rootfs', bind = isBind(cfg[key]), unpriv = !!cfg.unprivileged;
  openForm({
    title: `Edit ${root ? 'the root disk' : 'mount ' + key.slice(2)} of ${who(g)}`, ok: 'Save',
    intro: prop(p, '') || prop(p, 'volume'),
    fields: [
      ...(root ? [] : [
        { k: 'path', label: 'Path in the container', def: prop(p, 'mp'), req: true, wide: true, check: (x: string) => (/^\/[^,]+$/.test(x) ? undefined : 'A full path, like /mnt/data, without commas.') },
        { k: 'ro', label: 'Read-only', type: 'check' as const, def: on(flag(p, 'ro')) },
      ]),
      ...(root || bind ? [] : [{ k: 'backup', label: 'Include it in backups', type: 'check' as const, def: on(flag(p, 'backup')) }]),
      { k: 'replicate', label: 'Include it in replication', type: 'check', def: on(flag(p, 'replicate', true)) },
      { k: 'mountoptions', label: 'Mount options', wide: true, def: prop(p, 'mountoptions').replace(/;/g, ' '), placeholder: 'none', help: `Any of ${MOUNT_OPTIONS.join(', ')}`, check: mountOptionsCheck, more: !root },
      ...(bind ? [] : [{ k: 'acl', label: 'ACLs', type: 'select' as const, def: prop(p, 'acl'), options: [['', 'default'], ['1', 'on'], ['0', 'off']] as Opt[], more: true }]),
      ...(bind || unpriv ? [] : [{ k: 'quota', label: 'User quotas', type: 'check' as const, def: on(flag(p, 'quota')), help: 'Not possible on ZFS', more: true }]),
    ],
    submit: (v) => save(g, cfg, key, buildMount(key, cfg[key], v, unpriv)),
  });
};
