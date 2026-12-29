// The picture of a guest on its card. The order: the one
// a person picked, the icon of the community script that made it, the icon of
// that script's project when it isn't the main one, the community scripts' own
// logo, and then its operating system. A picture that doesn't load gives way to
// the next. Kept as short names, so they can be stored: icon:<name>, os:<name>,
// logo, or an https address.
import logo from '../app/community-scripts.png';
import { appOf, iconSrcs } from './scripts';
import { OS_PICTURES } from './ospictures.gen';

export type GuestCfg = { tags?: string; description?: string; hostname?: string; name?: string; ostype?: string };

// ---- operating systems --------------------------------------------------------

const drawn = (colour: string, d: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-3 -3 30 30"><rect x="-3" y="-3" width="30" height="30" rx="5" fill="#f4f5f7"/><path fill="${colour}" d="${d}"/></svg>`)}`;
const OS = new Map([...OS_PICTURES, ['windows', 'Windows', '0078D4', 'M0 0h11.4v11.4H0zM12.6 0H24v11.4H12.6zM0 12.6h11.4V24H0zM12.6 12.6H24V24H12.6z'] as const].map(([k, name, hex, d]) => [k as string, { name, src: drawn(`#${hex}`, d) }]));
export const osNames = [...OS].map(([k, x]) => [k, x.name] as [string, string]).sort((a, b) => a[1].localeCompare(b[1]));
/** The names the guest agent and Proxmox use, where they aren't the picture's. */
const SAME: Record<string, string> = { arch: 'archlinux', mswindows: 'windows', rhel: 'redhat', 'opensuse-leap': 'opensuse', 'opensuse-tumbleweed': 'opensuse', sles: 'opensuse', l24: 'linux', l26: 'linux' };
/** The picture's name for an operating system; '' when it isn't known. `told`: what the guest agent says, which counts first when there is a picture of it. */
export function osOf(ostype?: string, told?: string): string {
  for (const x of [told, ostype]) {
    const id = String(x ?? '').toLowerCase(), k = SAME[id] ?? (/^(win|w2k|wxp|wvista)/.test(id) ? 'windows' : id);
    if (OS.has(k)) return k;
  }
  return '';
}

// ---- picked by hand -------------------------------------------------------------

/** Kept in the guest's notes as a comment, so it goes along with a backup or a clone and everyone sees it. */
const MARK = /\n*<!--\s*easyvisor-icon:\s*(\S+?)\s*-->/g;
const GOOD = /^(?:(?:icon|os):[a-z0-9][a-z0-9._-]{0,80}|https:\/\/[^\s<>"'`]{4,500})$/i;
export const pickedOf = (notes: unknown): string => { const x = [...String(notes ?? '').matchAll(MARK)].at(-1)?.[1] ?? ''; return GOOD.test(x) && !x.includes('--') ? x : ''; };
/** The notes without it, as people read and write them. */
export const notesOf = (notes: unknown) => String(notes ?? '').replace(MARK, '');
export const withPicked = (notes: unknown, pic: string) => { const n = notesOf(notes).trimEnd(); return pic ? `${n}${n ? '\n\n' : ''}<!-- easyvisor-icon: ${pic} -->` : n; };
/** What someone typed: an address, or a name from selfh.st/icons. Null when it can't be one. */
export function typedPicture(x: string): string | null {
  const t = x.trim(), ref = /^https?:/i.test(t) ? t : `icon:${t.toLowerCase().replace(/\s+/g, '-').replace(/\.webp$/, '')}`;
  return GOOD.test(ref) && !ref.includes('--') ? ref : null;
}

// ---- the order ------------------------------------------------------------------

const TAGGED = /(^|[;,\s])(community-script|proxmox-helper-scripts)($|[;,\s])/;
/** The owner of a copy of the scripts project that someone else keeps, from the links in the notes. */
export function otherProject(notes: unknown): string {
  for (const m of String(notes ?? '').matchAll(/https:\/\/(?:raw\.githubusercontent|github)\.com\/([a-z\d](?:[a-z\d-]{0,38}))\/([a-z\d._-]+)/gi)) if (/^proxmox(ve|ved|-?helper|-?scripts)/i.test(m[2]) && !/^(community-scripts|tteck)$/i.test(m[1])) return m[1];
  return '';
}

/** A guest's pictures, best first. */
export function picturesOf(type: 'lxc' | 'qemu', cfg: GuestCfg, told?: string): string[] {
  const notes = String(cfg.description ?? ''), picked = pickedOf(notes), app = appOf(type, cfg), other = otherProject(notes);
  const script = !!app || !!other || TAGGED.test(cfg.tags ?? '') || /community-scripts\.(org|github\.io)|helper-scripts\.com/i.test(notes);
  const os = osOf(cfg.ostype, told);
  return [picked, app && `icon:${app.icon}`, other && `https://github.com/${other}.png?size=80`, script && 'logo', os && `os:${os}`].filter((x): x is string => !!x);
}
/** The addresses to try for these. */
export const srcsOf = (refs: string[]): string[] => refs.flatMap((r) => (r === 'logo' ? [logo] : r.startsWith('os:') ? OS.get(r.slice(3))?.src ?? [] : r.startsWith('icon:') ? iconSrcs(r.slice(5)) : [r]));
