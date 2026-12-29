// What the guest option, boot order, passthrough and Cloud-Init forms write.
// Pure, so it can be tested; the forms are in optionforms.ts and
// passthrough.ts. As in devices.ts, an edit keeps the parts a form doesn't show.
import type { Vals } from './form.svelte';
import { parse, print, prop, flag, set, setFlag, ipMode, type Props } from './devices';

/**
 * Only what differs from the saved settings, so a form that shows twenty
 * options changes one. An empty value means "back to the default". `defaults`
 * says what a setting that isn't saved means, so saving that is no change.
 */
export function changes(cfg: any, want: Record<string, string | undefined>, defaults: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {}, del: string[] = [];
  for (const [k, v] of Object.entries(want)) {
    if (v === undefined) continue;
    const saved = cfg[k] !== undefined && cfg[k] !== null;
    const now = saved ? String(cfg[k]) : '';
    if (v === now || (!saved && v === defaults[k])) continue;
    if (v) out[k] = v;
    else if (saved) del.push(k);
  }
  if (del.length) out.delete = del.join(',');
  if (Object.keys(out).length && cfg.digest) out.digest = cfg.digest;
  return out;
}

// ---- options --------------------------------------------------------------------

/** startup is "order=1,up=30,down=60"; the order can also stand alone. */
export function readStartup(raw: unknown) {
  const p = parse(raw);
  return { order: prop(p, 'order') || prop(p, ''), up: prop(p, 'up'), down: prop(p, 'down') };
}
export const buildStartup = (v: Vals) => print((['order', 'up', 'down'] as const).filter((k) => v[k]).map((k) => [k, v[k]]));

export const agentOn = (raw: unknown) => { const p = parse(raw); return prop(p, '') ? prop(p, '') === '1' : flag(p, 'enabled'); };
export function buildAgent(raw: unknown, v: Vals): string {
  let p = parse(raw).map(([k, x]): [string, string] => [k || 'enabled', x]);
  if (agentOn(raw) !== !!v.agent) p = p.some(([k]) => k === 'enabled') ? set(p, 'enabled', v.agent ? '1' : '0') : [['enabled', v.agent ? '1' : '0'], ...p];
  if (v.agent) {
    p = setFlag(p, 'fstrim_cloned_disks', !!v.fstrim);
    p = setFlag(p, 'freeze-fs', !!v.freezefs, true);
    p = set(p, 'type', v.agenttype);
  }
  const next = print(p);
  return next === print(parse(raw).map(([k, x]) => [k || 'enabled', x])) ? String(raw ?? '') : next;
}

export const HOTPLUG = ['disk', 'network', 'usb', 'memory', 'cpu', 'cloudinit'];
const HOTPLUG_DEF = ['disk', 'network', 'usb'];
export function readHotplug(raw: unknown): string[] {
  const s = String(raw ?? '1');
  return s === '0' ? [] : s === '1' || s === '' ? HOTPLUG_DEF : s.split(',').map((x) => x.trim()).filter(Boolean);
}
/** Written only when the choice changed; the default set clears the setting, none is "0". */
export function buildHotplug(raw: unknown, on: string[]): string {
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  if (same(readHotplug(raw), on)) return String(raw ?? '');
  return same(on, HOTPLUG_DEF) ? '' : on.length ? on.join(',') : '0';
}

export function buildSpice(raw: unknown, v: Vals): string {
  const p = setFlag(parse(raw), 'foldersharing', !!v.folders);
  return print((v.video || 'off') === (prop(p, 'videostreaming') || 'off') ? p : set(p, 'videostreaming', v.video === 'off' ? '' : v.video));
}

export const SMBIOS = ['manufacturer', 'product', 'version', 'serial', 'sku', 'family'];
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const unb64 = (s: string) => { try { return new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0))); } catch { return s; } };
export function readSmbios(raw: unknown): Vals {
  const p = parse(raw), enc = flag(p, 'base64');
  return { uuid: prop(p, 'uuid'), ...Object.fromEntries(SMBIOS.map((k) => [k, enc ? unb64(prop(p, k)) : prop(p, k)])) };
}
/** The texts are stored in base64, since they may hold commas and spaces. */
export function buildSmbios(raw: unknown, v: Vals): string {
  const now = readSmbios(raw);
  if (Object.keys(now).every((k) => now[k] === (v[k] ?? ''))) return String(raw ?? '');
  const texts = SMBIOS.filter((k) => v[k]).map((k): [string, string] => [k, b64(v[k])]);
  return print([...(v.uuid ? [['uuid', v.uuid] as [string, string]] : []), ...(texts.length ? [['base64', '1'] as [string, string]] : []), ...texts]);
}

// Container features. "mount" lists the filesystems the container may mount.
export function readFeatures(raw: unknown) {
  const p = parse(raw), mounts = prop(p, 'mount').split(';').filter(Boolean);
  return { nesting: flag(p, 'nesting'), keyctl: flag(p, 'keyctl'), fuse: flag(p, 'fuse'), mknod: flag(p, 'mknod'), nfs: mounts.includes('nfs'), cifs: mounts.includes('cifs') };
}
export function buildFeatures(raw: unknown, v: Vals): string {
  let p = parse(raw);
  // A part the form didn't show (undefined) stays as it is.
  for (const k of ['nesting', 'keyctl', 'fuse', 'mknod']) if (v[k] !== undefined) p = setFlag(p, k, !!v[k]);
  let mounts = prop(p, 'mount').split(';').filter(Boolean);
  for (const k of ['nfs', 'cifs']) if (v[k] !== undefined && !!v[k] !== mounts.includes(k)) mounts = v[k] ? [...mounts, k] : mounts.filter((m) => m !== k);
  return print(set(p, 'mount', mounts.join(';')));
}

/** Environment variables: one per line in the form, separated by NUL in Proxmox. */
export const readEnv = (raw: unknown) => String(raw ?? '').split('\0').filter(Boolean).join('\n');
export const buildEnv = (text: string) => text.split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.trim()).join('\0');
export const envCheck = (text: string) => { const bad = text.split('\n').find((l) => l.trim() && !/^\w+=/.test(l)); return bad === undefined ? undefined : `One NAME=value per line; this isn't: ${bad.slice(0, 40)}`; };

// ---- boot order -----------------------------------------------------------------

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
const isCd = (v: unknown) => /media=cdrom/.test(String(v));
/** Everything a VM can boot from: disks, CD drives, network cards, and passed-through USB and PCI devices. */
export const bootable = (cfg: any): string[] => Object.keys(cfg)
  .filter((k) => /^(scsi|virtio|sata|ide|net|usb|hostpci)\d+$/.test(k) && !/cloudinit/.test(String(cfg[k])) && !(/^usb/.test(k) && /spice/.test(String(cfg[k]))))
  .sort(byName);

/** The devices it boots from, in order. Older VMs have letters instead: c the boot disk, d the CD drives, n the network. */
export function readBoot(cfg: any): string[] {
  if (cfg.boot === '') return [];
  const all = bootable(cfg), p = parse(cfg.boot);
  if (p.some(([k]) => k === 'order')) return prop(p, 'order').split(';').filter((k) => all.includes(k));
  const letters = prop(p, 'legacy') || prop(p, '') || 'cdn';
  return [...new Set([...letters].flatMap((l) => (l === 'c' ? all.filter((k) => k === cfg.bootdisk) : l === 'd' ? all.filter((k) => isCd(cfg[k])) : l === 'n' ? all.filter((k) => /^net/.test(k)) : [])))];
}
export const buildBoot = (order: string[]) => `order=${order.join(';')}`;

// ---- USB and PCI -----------------------------------------------------------------

/** What a passthrough points at: "mapping=<name>", "host=<address>" or "spice". */
export function target(raw: unknown): string {
  const p = parse(raw);
  if (prop(p, 'mapping')) return `mapping=${prop(p, 'mapping')}`;
  const h = prop(p, 'host') || prop(p, '');
  return !h || h === 'spice' ? h : `host=${h}`;
}
function setTarget(raw: unknown, to: string): Props {
  const p = parse(raw);
  const same = (x: string) => x.replace(/^host=/, '').split(';').map((a) => a.replace(/^0000:(?=[0-9a-f]{2}:)/i, '')).join(';');
  if (target(raw).split('=')[0] === to.split('=')[0] && same(target(raw)) === same(to)) return p;
  return [...parse(to).map(([k, v]): [string, string] => (k ? [k, v] : ['host', v])), ...p.filter(([k]) => k && k !== 'host' && k !== 'mapping')];
}
export const buildUsb = (raw: unknown, v: Vals) => print(setFlag(setTarget(raw, v.usb), 'usb3', !!v.usb3));

/** PCI addresses come with or without the domain, and without the function when all of them are passed through. */
export const allFunctions = (to: string) => /^host=[^;]*:[0-9a-f]{2}$/i.test(to);
export const pciAddress = (addr: string) => (/^[0-9a-f]{4,}:/i.test(addr) && addr.split(':').length === 3 ? addr : `0000:${addr}`);
export function buildPci(raw: unknown, v: Vals): string {
  const to = v.allfn && v.pci.startsWith('host=') ? v.pci.replace(/\.[0-7]$/, '') : v.pci;
  let p = setTarget(raw, to);
  p = setFlag(p, 'pcie', !!v.pcie);
  p = setFlag(p, 'x-vga', !!v.xvga);
  p = setFlag(p, 'rombar', !!v.rombar, true);
  return print(set(p, 'mdev', v.mdev));
}

/** A device file of the node, given to a container. */
export function buildDev(raw: unknown, v: Vals): string {
  const old = parse(raw).map(([k, x]): [string, string] => [k || 'path', x]);
  if (raw !== undefined && prop(old, 'path') === v.path && ['uid', 'gid', 'mode'].every((k) => prop(old, k) === (v[k] ?? '')) && flag(old, 'deny-write') === !!v.ro) return String(raw);
  let p: Props = [['path', v.path], ...old.filter(([k]) => k !== 'path')];
  for (const k of ['uid', 'gid', 'mode']) p = set(p, k, v[k]);
  return print(setFlag(p, 'deny-write', !!v.ro));
}

// ---- Cloud-Init -------------------------------------------------------------------

/** The Cloud-Init drive's name, like ide2, if the VM has one. */
export const ciDrive = (cfg: any) => Object.keys(cfg ?? {}).find((k) => /^(ide|sata|scsi)\d+$/.test(k) && /(^|[:/=])(vm-\d+-)?cloudinit/.test(String(cfg[k]).split(',')[0])) ?? '';

const unescape = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
export const readKeys = (raw: unknown) => unescape(String(raw ?? '')).trim();
/** Proxmox wants the keys URL-encoded inside the (also encoded) request. */
export const buildKeys = (text: string) => encodeURIComponent(text.split('\n').map((l) => l.trim()).filter(Boolean).join('\n')).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const KEY = /^(?:.*\s)?(ssh-(ed25519|rsa|dss)|ecdsa-sha2-nistp\d+|sk-(ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com)\s+[A-Za-z0-9+/]+=*(\s.*)?$/;
export const keysCheck = (text: string) => { const i = text.split('\n').findIndex((l) => l.trim() && !KEY.test(l.trim())); return i < 0 ? undefined : `Line ${i + 1} isn't a public key. Those start with ssh-ed25519, ssh-rsa or similar.`; };
/** Name each key by its comment, for showing. */
export const keyNames = (raw: unknown) => readKeys(raw).split('\n').filter(Boolean).map((l) => { const w = l.trim().split(/\s+/); const i = w.findIndex((x) => /^(ssh|ecdsa|sk)-/.test(x)); return w.slice(i + 2).join(' ') || w[i] || 'key'; });

/** Without an address, Proxmox uses DHCP on IPv4. */
export function readIp(raw: unknown): Vals {
  const p = parse(raw), ip = prop(p, 'ip'), ip6 = prop(p, 'ip6');
  const m4 = ipMode(ip), m6 = ipMode(ip6);
  return { mode4: !ip && !ip6 ? 'dhcp' : m4, mode6: m6, ip: m4 === 'static' ? ip : '', ip6: m6 === 'static' ? ip6 : '', gw: prop(p, 'gw'), gw6: prop(p, 'gw6') };
}
export function buildIp(raw: unknown, v: Vals): string {
  const now = readIp(raw);
  if (['mode4', 'mode6'].every((k) => now[k] === v[k]) && ['ip', 'gw', 'ip6', 'gw6'].every((k) => now[k] === (v[k] ?? ''))) return String(raw ?? '');
  const out: Props = [];
  for (const [ip, gw, mode] of [['ip', 'gw', v.mode4], ['ip6', 'gw6', v.mode6]]) {
    if (mode === 'none') continue;
    out.push([ip, mode === 'static' ? v[ip] : mode]);
    if (mode === 'static' && v[gw]) out.push([gw, v[gw]]);
  }
  return print(out);
}
