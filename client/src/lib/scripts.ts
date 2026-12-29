// Community scripts (github.com/community-scripts, MIT licence).
// The list comes from the project's repository, read in the person's own
// browser and kept for a day; a script's own files when it is opened. The
// scripts live in one repository and the code they share in another, so a
// version is a commit of each, and both are fixed when a script runs.
import { opt } from './api';
import { parseScript, type Details } from './scriptparse';
import { CATEGORIES, INFO, INFO_COMMIT } from './scriptinfo.gen';

export type { Details, Question } from './scriptparse';
const SCRIPTS = 'community-scripts/ProxmoxVE', CORE = 'community-scripts/core';
export type Kind = 'ct' | 'vm' | 'addon' | 'pve';
/** One commit of the scripts and one of their shared code. */
export type Version = { sha: string; core: string };
export type Script = { slug: string; kind: Kind; path: string; name: string; /** what it is, in a line */ line?: string; cats: number[]; icon?: string; /** of its web page */ port?: number };
export type Catalog = Version & { at: number; scripts: Script[] };

export const KINDS: { kind: Kind; label: string; tag: string; verb: string; how: string }[] = [
  { kind: 'ct', label: 'Containers', tag: 'LXC', verb: 'Install', how: 'Creates a new container on a node and installs the app in it.' },
  { kind: 'vm', label: 'VMs', tag: 'VM', verb: 'Create VM', how: 'Creates a new virtual machine on a node.' },
  { kind: 'addon', label: 'Add-ons', tag: 'Add-on', verb: 'Install', how: 'Installs into an existing guest or the node itself. No new guest is created.' },
  { kind: 'pve', label: 'PVE tools', tag: 'PVE tool', verb: 'Run', how: 'Runs on the node itself, as root.' },
];
export const kindInfo = (k: Kind) => KINDS.find((x) => x.kind === k)!;

// ---- the list ---------------------------------------------------------------

const info = new Map(INFO.map((x) => [x[0], x]));
const catNames = new Map(CATEGORIES);
export const catName = (id: number | undefined) => catNames.get(id ?? 0) ?? '';

const pretty = (slug: string, kind: Kind) =>
  slug.replace(kind === 'vm' ? /-vm$/ : /$^/, '').split('-').map((w) => (/^\d/.test(w) || !w ? w : w[0].toUpperCase() + w.slice(1))).join(' ');

/** The scripts among a repository's files. */
export function scriptsIn(paths: string[]): Script[] {
  const out: Script[] = [];
  for (const path of paths) {
    const m = path.match(/^(ct|vm|tools\/addon|tools\/pve)\/([a-z0-9][a-z0-9._-]*)\.sh$/i);
    if (!m) continue;
    const kind = (m[1] === 'tools/addon' ? 'addon' : m[1] === 'tools/pve' ? 'pve' : m[1]) as Kind;
    const i = info.get(m[2]) ?? info.get(m[2].replace(/^alpine-/, ''));
    out.push({ slug: m[2], kind, path, name: i ? (i[0] === m[2] ? i[1] : `${i[1]} (Alpine)`) : pretty(m[2], kind), line: i?.[5], cats: i?.[2] ?? [], icon: i?.[3] || undefined, port: i?.[4] || undefined });
  }
  return out;
}

async function github(path: string, accept = 'application/vnd.github+json'): Promise<Response> {
  const r = await fetch(`https://api.github.com/repos/${path}`, { credentials: 'omit', headers: { Accept: accept } });
  if (!r.ok) throw new Error(r.status === 403 || r.status === 429 ? 'GitHub is limiting requests from this address for now; try again in an hour.' : `GitHub answered ${r.status}.`);
  return r;
}
const SHA = /^[0-9a-f]{40}$/;
async function newest(repo: string): Promise<string> {
  const s = (await (await github(`${repo}/commits/main`, 'application/vnd.github.sha')).text()).trim();
  if (!SHA.test(s)) throw new Error("GitHub's answer wasn't a commit.");
  return s;
}

const CACHE = 'ev_cs_list';
type Kept = Version & { at: number; paths: string[] };
let loaded: Catalog | null = null;
export async function loadCatalog(force = false): Promise<Catalog> {
  const fresh = (at: number) => Date.now() - at < 86400e3;
  if (!force) {
    if (loaded && fresh(loaded.at)) return loaded;
    try { const c = JSON.parse(localStorage[CACHE]) as Kept; if (SHA.test(c.sha) && SHA.test(c.core) && fresh(c.at)) return (loaded = { sha: c.sha, core: c.core, at: c.at, scripts: scriptsIn(c.paths) }); } catch { /* read it again */ }
  }
  const [sha, core] = await Promise.all([newest(SCRIPTS), newest(CORE)]);
  const t = (await (await github(`${SCRIPTS}/git/trees/${sha}?recursive=1`)).json()) as { tree: { path: string; type: string }[] };
  const scripts = scriptsIn(t.tree.filter((x) => x.type === 'blob').map((x) => x.path));
  const at = Date.now();
  try { delete localStorage.ev_cs_catalog; localStorage[CACHE] = JSON.stringify({ sha, core, at, paths: scripts.map((s) => s.path) } satisfies Kept); } catch { /* no room: read it next time */ }
  return (loaded = { sha, core, at, scripts });
}

// ---- one script ---------------------------------------------------------------

export const raw = (sha: string, path: string) => `https://raw.githubusercontent.com/${SCRIPTS}/${sha}/${path}`;
export const sourceUrl = (sha: string, path: string) => `https://github.com/${SCRIPTS}/blob/${sha}/${path}`;
export const pageUrl = (s: Script) => `https://community-scripts.org/scripts/${s.slug}`;
export const iconFile = (icon: string) => (icon.endsWith('.png') ? icon : `${icon}.webp`);
export const iconUrl = (icon: string) => `https://cdn.jsdelivr.net/gh/selfhst/icons@main/${icon.endsWith('.png') ? `png/${icon}` : `webp/${icon}.webp`}`;
/** The name of an app's icon. A script newer than the built-in list usually has one of its own name. */
export const iconName = (s: Script) => s.icon ?? s.slug.replace(/^alpine-|-vm$/g, '');
/** Where to find the icon of an app that is installed: the copy made then, which only Easyvisor's web server can hand out, and then its makers' site. */
export const iconSrcs = (icon: string) => [...(import.meta.env.MODE === 'web' ? [`/easyvisor/v1/icon/${iconFile(icon)}`] : []), iconUrl(icon)];
/** A container script's second half, run inside the new container. */
export const installPath = (s: Script) => (s.kind === 'ct' ? `install/${s.slug}-install.sh` : null);

/** A file's text; '' when there is none. */
async function text(url: string): Promise<string> {
  const r = await fetch(url, { credentials: 'omit' });
  if (r.status === 404) return '';
  if (!r.ok) throw new Error(`Couldn't read the script (${r.status}).`);
  return (await r.text()).slice(0, 400_000);
}

const seen = new Map<string, Promise<Details>>();
export function details(sha: string, s: Script): Promise<Details> {
  const key = sha + s.path;
  let p = seen.get(key);
  if (!p) {
    p = Promise.all([text(raw(sha, s.path)), s.kind === 'ct' ? text(raw(sha, installPath(s)!)) : '']).then(([a, b]) => {
      if (!a) throw new Error("This version of the project doesn't have that script.");
      const d = parseScript(a, s.slug, b);
      // the other kinds have no size to tell this from
      return s.kind === 'ct' ? d : { ...d, retired: false };
    });
    p.catch(() => seen.delete(key));
    seen.set(key, p);
  }
  return p;
}

export type About = { description: string; website?: string; docs?: string; notes: { text: string; warn: boolean }[]; login?: string };
const web = (u: unknown) => (typeof u === 'string' && /^https?:\/\//.test(u) ? u : undefined);
/** The project's own words about it, from the last public copy (March 2026). Null when it's newer than that. */
export async function about(s: Script): Promise<About | null> {
  const slug = info.has(s.slug) ? s.slug : s.slug.replace(/^alpine-/, '');
  if (!info.has(slug)) return null;
  const d = JSON.parse(await text(raw(INFO_COMMIT, `json/${slug}.json`)) || 'null') as any;
  if (!d) return null;
  const { username: u, password: p } = d.default_credentials ?? {};
  return { description: String(d.description ?? ''), website: web(d.website), docs: web(d.documentation), login: u || p ? [u, p].filter(Boolean).join(' / ') : undefined,
    notes: (Array.isArray(d.notes) ? d.notes : []).filter((n: any) => n?.text).map((n: any) => ({ text: String(n.text), warn: n.type === 'warning' })) };
}

export type Past = Version & { date: string; what: string };
/** Earlier versions of a script that can run without loading newer shared code, newest first. */
export async function versions(s: Script): Promise<Past[]> {
  type Commit = { sha: string; commit: { message: string; committer: { date: string } } };
  const commits = async (q: string) => (await (await github(q)).json()) as Commit[];
  const [l, core] = await Promise.all([commits(`${SCRIPTS}/commits?path=${encodeURIComponent(s.path)}&per_page=8`), commits(`${CORE}/commits?per_page=100`)]);
  const coreAt = async (date: string) => (core.find((c) => c.commit.committer.date <= date) ?? (await commits(`${CORE}/commits?until=${encodeURIComponent(date)}&per_page=1`))[0])?.sha;
  const all = await Promise.all(l.map(async (c): Promise<Past | null> => {
    const date = c.commit.committer.date;
    if (!SHA.test(c.sha) || !(await text(raw(c.sha, s.path))).includes('COMMUNITY_SCRIPTS_CORE_URL')) return null;
    const then = await coreAt(date);
    return SHA.test(then ?? '') ? { sha: c.sha, core: then!, date, what: c.commit.message.split('\n')[0].slice(0, 80) } : null;
  }));
  return all.filter((x): x is Past => !!x);
}

// ---- what made a guest -------------------------------------------------------------

const norm = (t: unknown) => String(t ?? '').toLowerCase().replace(/\b(lxc|vm|container)\b/g, '').replace(/[^a-z0-9]/g, '');
const slugIn = (notes: string) => notes.match(/community-scripts\.(?:org|github\.io\/ProxmoxVE)\/scripts(?:\/|\?id=)([a-z0-9][a-z0-9._-]*)/i)?.[1].toLowerCase();
/** The script that made a guest, from the notes and tag it left; null when it wasn't one. */
export function madeBy(type: 'lxc' | 'qemu', cfg: { tags?: string; description?: string; hostname?: string; name?: string }, scripts: Script[]): Script | null {
  const notes = String(cfg.description ?? '');
  const tagged = String(cfg.tags ?? '').split(/[;,\s]+/).some((t) => t === 'community-script' || t === 'proxmox-helper-scripts');
  if (!tagged && !/community-scripts|helper-scripts\.com/i.test(notes)) return null;
  const l = scripts.filter((s) => s.kind === (type === 'lxc' ? 'ct' : 'vm'));
  const slug = slugIn(notes);
  const byslug = slug && l.find((s) => s.slug === slug || s.slug === `${slug}-vm`);
  if (byslug) return byslug;
  const names = [notes.match(/<h2[^>]*>([^<]+)<\/h2>/i)?.[1], cfg.hostname ?? cfg.name].map(norm).filter(Boolean);
  for (const n of names) { const s = l.find((x) => norm(x.slug) === n || norm(x.name) === n); if (s) return s; }
  // "AdGuard Home" for "adguard", never on short names
  for (const n of names) { const s = l.find((x) => { const a = norm(x.slug); return Math.min(a.length, n.length) >= 5 && (a.startsWith(n) || n.startsWith(a)); }); if (s) return s; }
  return null;
}

const known = INFO.flatMap(([slug]) => scriptsIn([`ct/${slug}.sh`, `vm/${slug}.sh`]));
/** The app a script installed in a guest, for its notes: from the built-in list, or from the link to its page. Asks nobody. */
export function appOf(type: 'lxc' | 'qemu', cfg: Parameters<typeof madeBy>[1]): { name: string; icon: string } | null {
  const s = madeBy(type, cfg, known), slug = slugIn(String(cfg.description ?? ''));
  return s ? { name: s.name, icon: iconName(s) } : slug ? { name: pretty(slug, 'ct'), icon: slug } : null;
}

/** Guests that community scripts made, by the script's path. */
export async function installed(guests: { node?: string; type: string; vmid?: number; name?: string; tags?: string }[], scripts: Script[]): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  await Promise.all(guests.filter((g) => /community-script|proxmox-helper-scripts/.test(String(g.tags ?? ''))).map(async (g) => {
    const cfg = await opt<any>(`/nodes/${g.node}/${g.type}/${g.vmid}/config`);
    const s = madeBy(g.type as 'lxc' | 'qemu', { ...cfg, tags: cfg?.tags ?? g.tags, name: g.name }, scripts);
    if (s) out.set(s.path, [...(out.get(s.path) ?? []), g.vmid!].sort((a, b) => a - b));
  }));
  return out;
}
