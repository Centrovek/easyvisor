// Reading and changing the "property strings" Proxmox stores devices as, such
// as "local-lvm:vm-100-disk-0,cache=writeback,size=32G". An edit changes only
// the parts the form shows; everything else in the string stays as it was.
// Pure, so it can be tested; the forms are in deviceforms.ts.
import type { Vals } from './form.svelte';

/** The parts in order. A part without "=" (the volume, or a new card's model) has the key ''. */
export type Props = [key: string, value: string][];

export const parse = (s: unknown): Props => String(s ?? '').split(',').filter(Boolean).map((x) => { const i = x.indexOf('='); return i < 0 ? ['', x] : [x.slice(0, i), x.slice(i + 1)]; });
export const print = (p: Props) => p.map(([k, v]) => (k ? `${k}=${v}` : v)).join(',');
export const prop = (p: Props, k: string) => p.find(([x]) => x === k)?.[1] ?? '';

/** Set a part, or take it out when the value is empty. */
export function set(p: Props, k: string, v: string | undefined): Props {
  if (!v) return p.filter(([x]) => x !== k);
  return p.some(([x]) => x === k) ? p.map(([x, y]) => [x, x === k ? v : y]) : [...p, [k, v]];
}
/** An on/off part; Proxmox accepts 1, on, yes and true. `def` is what leaving it out means. */
export const flag = (p: Props, k: string, def = false) => { const v = prop(p, k); return v ? /^(1|on|yes|true)$/i.test(v) : def; };
export function setFlag(p: Props, k: string, want: boolean, def = false, on = '1'): Props {
  if (flag(p, k, def) === want) return p;
  return set(p, k, want === def ? '' : want ? on : '0');
}

// ---- VM disks and CD drives ----------------------------------------------------

export const bus = (key: string) => key.replace(/\d+$/, '');
/** What each bus supports, as in Proxmox's schema for the drive. */
export const busHas = { iothread: (key: string) => /^(scsi|virtio)\d/.test(key), ro: (key: string) => /^(scsi|virtio)\d/.test(key), ssd: (key: string) => !/^virtio\d/.test(key) };
export const LIMITS = ['mbps_rd', 'mbps_wr', 'iops_rd', 'iops_wr', 'mbps_rd_max', 'mbps_wr_max', 'iops_rd_max', 'iops_wr_max'];

export function buildDisk(key: string, raw: string, v: Vals): string {
  let p = parse(raw);
  p = set(p, 'cache', v.cache);
  p = set(p, 'aio', v.aio);
  if (flag(p, 'discard') !== !!v.discard) p = set(p, 'discard', v.discard ? 'on' : '');
  if (busHas.ssd(key)) p = setFlag(p, 'ssd', !!v.ssd);
  if (busHas.iothread(key)) p = setFlag(p, 'iothread', !!v.iothread);
  if (busHas.ro(key)) p = setFlag(p, 'ro', !!v.ro);
  p = setFlag(p, 'backup', !!v.backup, true);
  p = setFlag(p, 'replicate', !!v.replicate, true);
  for (const k of LIMITS) p = set(p, k, v[k]);
  return print(p);
}

/** Put another ISO in a CD drive ('none' empties it, 'cdrom' is the node's own drive). */
export function buildCd(raw: string, iso: string): string {
  const p = parse(raw);
  if ((prop(p, '') || prop(p, 'file')) === iso) return raw;
  return print([['', iso], ...p.filter(([k]) => k && k !== 'file' && k !== 'size')]);
}

// ---- network cards ---------------------------------------------------------------

const MAC = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i;
/** A MAC address a card may have: the first byte must be even, or it's a multicast address. */
export const macCheck = (x: string) => (MAC.test(x) && parseInt(x.slice(0, 2), 16) % 2 === 0 ? undefined : 'Like BC:24:11:12:34:56, with an even second digit.');

/** A VM's card is stored as "virtio=<mac>,bridge=…". */
export function vmNic(raw: string) {
  const p = parse(raw);
  const m = p.find(([k, v]) => k && k !== 'macaddr' && MAC.test(v));
  return { p, model: m?.[0] ?? (prop(p, 'model') || prop(p, '')), mac: m?.[1] ?? prop(p, 'macaddr') };
}

const common = (p: Props, v: Vals): Props => {
  p = set(p, 'bridge', v.bridge);
  p = set(p, 'tag', v.vlan);
  p = setFlag(p, 'firewall', !!v.firewall);
  p = setFlag(p, 'link_down', !!v.link_down);
  p = set(p, 'mtu', v.mtu);
  return set(p, 'rate', v.rate);
};

export function buildVmNic(raw: string, v: Vals): string {
  const { p, model } = vmNic(raw);
  const rest = p.filter(([k]) => k && k !== model && k !== 'model' && k !== 'macaddr');
  const virtio = v.model === 'virtio';
  return print([v.mac ? [v.model, v.mac] : ['', v.model], ...set(common(rest, { ...v, mtu: virtio ? v.mtu : '' }), 'queues', virtio ? v.queues : '')]);
}

/** How a container's card gets its address: from the form's choice, or read from the string. */
export const ipMode = (ip: string) => (ip === 'dhcp' || ip === 'auto' ? ip : ip && ip !== 'manual' ? 'static' : 'none');

export function buildCtNic(raw: string, v: Vals): string {
  let p = parse(raw);
  p = set(p, 'name', v.name);
  p = set(p, 'hwaddr', v.mac);
  p = common(p, v);
  p = setFlag(p, 'host-managed', !!v.hostmanaged);
  for (const [ip, gw, mode] of [['ip', 'gw', v.mode4], ['ip6', 'gw6', v.mode6]]) {
    if (mode === 'none' && prop(p, ip) === 'manual') continue;
    p = set(p, ip, mode === 'static' ? v[ip] : mode === 'none' ? '' : mode);
    p = set(p, gw, mode === 'static' ? v[gw] : '');
  }
  return print(p);
}

const ip4 = (x: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(x) && x.split('.').every((n) => +n < 256);
const ip6 = (x: string) => { if (!/^[0-9a-f:.]+$/i.test(x) || !x.includes(':')) return false; try { new URL(`http://[${x}]/`); return true; } catch { return false; } };
const cidr = (ok: (x: string) => boolean, max: number) => (x: string) => { const [a, n, more] = x.split('/'); return ok(a) && /^\d+$/.test(n ?? '') && +n >= 1 && +n <= max && more === undefined; };
export const ipCheck = {
  ip: (x: string) => (cidr(ip4, 32)(x) ? undefined : 'An address and prefix, like 192.0.2.10/24.'),
  gw: (x: string) => (ip4(x) ? undefined : 'An IPv4 address.'),
  ip6: (x: string) => (cidr(ip6, 128)(x) ? undefined : 'An address and prefix, like 2001:db8::10/64.'),
  gw6: (x: string) => (ip6(x) ? undefined : 'An IPv6 address.'),
  list: (x: string) => (x.split(/[\s,;]+/).filter(Boolean).every((a) => ip4(a) || ip6(a)) ? undefined : 'IP addresses separated by spaces.'),
};

// ---- container disks ----------------------------------------------------------

export const MOUNT_OPTIONS = ['discard', 'lazytime', 'noatime', 'nodev', 'noexec', 'nosuid'];
const words = (x: string) => x.split(/[\s,;]+/).filter(Boolean);
export const mountOptionsCheck = (x: string) => { const bad = words(x).filter((w) => !MOUNT_OPTIONS.includes(w)); return bad.length ? `Not known: ${bad.join(', ')}.` : undefined; };
/** A folder or device of the node, rather than a volume Proxmox made. */
export const isBind = (raw: string) => (prop(parse(raw), '') || prop(parse(raw), 'volume')).startsWith('/');

export function buildMount(key: string, raw: string, v: Vals, unprivileged: boolean): string {
  let p = parse(raw);
  const bind = isBind(raw);
  if (key !== 'rootfs') {
    p = set(p, 'mp', v.path);
    p = setFlag(p, 'ro', !!v.ro);
    if (!bind) p = setFlag(p, 'backup', !!v.backup);
  }
  if (!bind) {
    p = set(p, 'acl', v.acl);
    if (!unprivileged) p = setFlag(p, 'quota', !!v.quota);
  }
  p = setFlag(p, 'replicate', !!v.replicate, true);
  p = set(p, 'mountoptions', words(v.mountoptions).join(';'));
  return print(p);
}
