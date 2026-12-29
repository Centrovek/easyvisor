// What the CPU, audio, random number generator and shared folder forms write.
// Pure, so it can be tested; the forms are in hardwareforms.ts. As in
// devices.ts, an edit keeps the parts a form doesn't show.
import type { Opt, Vals } from './form.svelte';
import { parse, print, prop, set, setFlag, type Props } from './devices';

/** Change the part Proxmox lets stand without its name ("host" for "cputype=host"), keeping the rest. */
function setMain(raw: unknown, name: string, to: string): Props {
  const p = parse(raw);
  if ((prop(p, '') || prop(p, name)) === to) return p;
  return [...(to ? [['', to] as [string, string]] : []), ...p.filter(([k]) => k && k !== name)];
}

// ---- CPU ---------------------------------------------------------------------------

export const cpuType = (raw: unknown) => { const p = parse(raw); return prop(p, '') || prop(p, 'cputype'); };
export const buildCpuType = (raw: unknown, type: string) => print(setMain(raw, 'cputype', type));

export type CpuModel = { name: string; custom?: number | boolean; abstract?: number | boolean; vendor?: string };
const VENDORS: Record<string, string> = { GenuineIntel: 'Intel', AuthenticAMD: 'AMD', HygonGenuine: 'Hygon' };
const COMMON: Opt[] = [['host', 'host (fastest, same CPUs only)'], ['x86-64-v2-AES', 'x86-64-v2-AES (migrates anywhere)'], ['x86-64-v3', 'x86-64-v3 (newer CPUs)'], ['x86-64-v4', 'x86-64-v4 (CPUs with AVX-512)'], ['x86-64-v2', 'x86-64-v2 (older CPUs)']];
/** The types to pick from: the usual ones first, then the custom models, then every real CPU by maker. */
export function cpuTypes(models: CpuModel[] | null): Opt[] {
  if (!models?.length) return [['', 'default (kvm64)'], ...COMMON];
  const has = (n: string) => models.some((m) => m.name === n);
  const common = COMMON.filter(([n]) => has(n));
  const rest = models.filter((m) => !m.custom && m.name !== 'kvm64' && !common.some(([n]) => n === m.name));
  const maker = (m: CpuModel) => VENDORS[m.vendor ?? ''] ?? '';
  const by = (a: CpuModel, b: CpuModel) => (maker(a) ? 0 : 1) - (maker(b) ? 0 : 1) || maker(a).localeCompare(maker(b)) || a.name.localeCompare(b.name, undefined, { numeric: true });
  return [['', has('kvm64') ? 'default (kvm64)' : 'default'], ...common,
    ...models.filter((m) => m.custom).sort(by).map((m): Opt => [m.name, `${m.name.replace(/^custom-/, '')} (custom model)`]),
    ...rest.sort(by).map((m): Opt => [m.name, maker(m) ? `${maker(m)} ${m.name}` : m.name])];
}

/** CPU flags switched on ('+') or off ('-') for this VM. */
export const readFlags = (raw: unknown): Record<string, string> => Object.fromEntries(prop(parse(raw), 'flags').split(';').filter(Boolean).map((f) => [f.slice(1), f[0]]));
/** `want` has '+', '-' or '' (as the CPU type has it) for each flag the form showed. */
export function buildFlags(raw: unknown, want: Record<string, string>): string {
  const now = readFlags(raw);
  if (Object.keys(want).every((f) => (now[f] ?? '') === want[f])) return String(raw ?? '');
  const next = Object.entries({ ...now, ...want }).filter(([, s]) => s);
  return print(set(parse(raw), 'flags', next.map(([f, s]) => s + f).join(';')));
}

/** The node's CPU threads a VM may run on, like "0-3,8". `max` is how many the node has. */
export function cpuListCheck(x: string, max?: number): string | undefined {
  for (const part of x.split(',')) {
    const m = /^\s*(\d+)(?:-(\d+))?\s*$/.exec(part);
    if (!m) return 'CPU numbers of the node, like 0-3,8.';
    const last = +(m[2] ?? m[1]);
    if (last < +m[1]) return `${part.trim()} runs backwards.`;
    if (max && last >= max) return `The node's CPUs are 0 to ${max - 1}.`;
  }
  return undefined;
}
export const limitCheck = (max: number) => (x: string) => (/^\d+(\.\d+)?$/.test(x) && +x <= max ? undefined : `A number of cores up to ${max}, like 2 or 1.5.`);
/** Proxmox cuts a weight above 10000 down to that, but an old one can still be saved. */
export const weightCheck = (saved: unknown, min: number) => (x: string) => (x === String(saved ?? '') || (/^\d+$/.test(x) && +x >= min && +x <= 10000) ? undefined : `A whole number from ${min} to 10000.`);

// ---- audio ---------------------------------------------------------------------------

export function buildAudio(raw: unknown, v: Vals): string {
  const p = set(parse(raw), 'device', v.audio);
  // Without a driver, Proxmox uses SPICE.
  return print((prop(p, 'driver') || 'spice') === v.sound ? p : set(p, 'driver', v.sound));
}
/** Proxmox turns SPICE on only for these displays. */
export const hasSpice = (vga: unknown) => { const p = parse(vga); return /^(qxl|virtio)/.test(prop(p, '') || prop(p, 'type')); };

// ---- random number generator -----------------------------------------------------------

/** Leaving the limit out means 1024 bytes; 0 means none, which the form shows as empty. */
export function readRng(raw: unknown) {
  const p = parse(raw), max = prop(p, 'max_bytes') || '1024';
  return { source: prop(p, '') || prop(p, 'source') || '/dev/urandom', max: +max === 0 ? '' : max, period: prop(p, 'period') };
}
export function buildRng(raw: unknown, v: Vals): string {
  const now = readRng(raw);
  let p = raw ? parse(raw) : [];
  if (!raw || now.source !== v.source) p = [['source', v.source], ...p.filter(([k]) => k && k !== 'source')];
  if (now.max !== v.max) p = set(p, 'max_bytes', v.max || '0');
  return print(set(p, 'period', v.period));
}

// ---- shared folders (virtiofs) -----------------------------------------------------------

export const shareName = (raw: unknown) => { const p = parse(raw); return prop(p, '') || prop(p, 'dirid'); };
export function buildShare(raw: unknown, v: Vals): string {
  let p = setMain(raw, 'dirid', v.folder);
  if ((prop(p, 'cache') || 'auto') !== v.cache) p = set(p, 'cache', v.cache === 'auto' ? '' : v.cache);
  p = setFlag(p, 'direct-io', !!v.directio);
  // Access lists bring extended attributes with them, so that part stays as it was.
  if (!v.acl) p = setFlag(p, 'expose-xattr', !!v.xattr);
  return print(setFlag(p, 'expose-acl', !!v.acl));
}
