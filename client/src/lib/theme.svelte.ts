// Themes: a theme file changes most of the design tokens (docs/DESIGN-STANDARDS.md)
// so each person can have the look they want. Format, see docs/THEMES.md:
//   { "name": "Light", "description": "…", "tokens": { "bg": "#f3f5f8", … } }
// Themes come from three places: the templates in src/themes/, the agent's
// themes folder on the node (shared by everyone on that cluster), and files a
// person imports into this browser. The chosen one is remembered per browser.
import { saveText } from './inapp';
import { CSS_TOKENS, STANDARD } from './tokens.gen';

export type ThemeFile = { name: string; description?: string; tokens: Record<string, string> };
export type Theme = ThemeFile & { id: string; source: 'template' | 'agent' | 'browser' };

/** Tokens a theme may change: every colour, shape and type token. Sizes and rules stay as the project sets them. */
export const THEMABLE = new Set<string>(CSS_TOKENS);
const SAFE_VALUE = /^[#(),.%\w\s'"+-]{1,120}$/;
const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** Checks a theme file; returns the problems, or none. Unknown tokens are reported, not used. */
export function validate(x: unknown): { theme?: ThemeFile; problems: string[] } {
  const problems: string[] = [];
  if (!x || typeof x !== 'object') return { problems: ['The file is not a theme (expected a JSON object).'] };
  const o = x as Record<string, unknown>;
  if (typeof o.name !== 'string' || !o.name.trim() || o.name.length > 60) problems.push('"name" must be text of 1 to 60 characters.');
  if (!o.tokens || typeof o.tokens !== 'object' || Array.isArray(o.tokens)) problems.push('"tokens" must be an object of token: value.');
  const tokens: Record<string, string> = {};
  for (const [k, v] of Object.entries((o.tokens as object) ?? {})) {
    if (!THEMABLE.has(k)) { problems.push(`"${k}" is not a token a theme can change.`); continue; }
    if (typeof v !== 'string' || !SAFE_VALUE.test(v)) { problems.push(`"${k}" has a value that isn't allowed.`); continue; }
    tokens[k] = v;
  }
  if (problems.some((p) => p.startsWith('"name"') || p.startsWith('"tokens"'))) return { problems };
  return { theme: { name: String(o.name).trim(), description: typeof o.description === 'string' ? o.description.slice(0, 200) : undefined, tokens }, problems };
}

export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'theme';

export const isSafe = (v: string) => SAFE_VALUE.test(v);

export const templates: Theme[] = Object.entries(import.meta.glob('../themes/*.json', { eager: true, import: 'default' }) as Record<string, ThemeFile>)
  .map(([path, f]) => ({ ...f, id: path.split('/').pop()!.replace(/\.json$/, ''), source: 'template' as const }))
  .sort((a, b) => (a.id === 'dark' ? -1 : b.id === 'dark' ? 1 : a.name.localeCompare(b.name)));

const KEY = 'ev_theme', LOCAL = 'ev_themes_local';
const loadLocal = (): Theme[] => { try { return (JSON.parse(localStorage[LOCAL] ?? '[]') as Theme[]).filter((t) => validate(t).theme); } catch { return []; } };

export const themes = $state({ current: (typeof localStorage !== 'undefined' && localStorage[KEY]) || 'dark', agent: [] as Theme[], local: loadLocal(), agentOk: false });
export const allThemes = () => [...templates, ...themes.agent, ...themes.local];
export const findTheme = (id: string) => allThemes().find((t) => t.id === id);

let target: HTMLStyleElement | null = null;
/** Where the chosen theme's CSS goes: a <style> after the tokens, in the page or the extension's shadow root. */
export function setThemeTarget(el: HTMLStyleElement | null) { target = el; applyTheme(); }

export function themeCss(t: Theme | ThemeFile | undefined) {
  const e = Object.entries(t?.tokens ?? {}).filter(([k, v]) => THEMABLE.has(k) && SAFE_VALUE.test(v));
  return e.length ? ':host,:root,.ev-root{' + e.map(([k, v]) => `--${k}:${v}`).join(';') + '}' : '';
}
export function applyTheme() { if (target) target.textContent = themeCss(findTheme(themes.current)); }
const chosen = $derived(findTheme(themes.current));
/** A token of the theme in use, for what code has to know; CSS uses var(--…). */
export const tokenNow = (k: string) => chosen?.tokens[k] ?? standard(k);

/** The standard value of a token, as DESIGN-STANDARDS.md sets it. */
export const standard = (k: string) => STANDARD[k] ?? '';

export function useTheme(id: string) {
  themes.current = id;
  try { localStorage[KEY] = id; } catch {}
  applyTheme();
}

/** Keeps an imported theme in this browser only. */
export function saveLocal(f: ThemeFile) {
  const id = 'local-' + slug(f.name);
  themes.local = [...themes.local.filter((t) => t.id !== id), { ...f, id, source: 'browser' }];
  try { localStorage[LOCAL] = JSON.stringify(themes.local); } catch {}
  return id;
}
export function removeLocal(id: string) {
  themes.local = themes.local.filter((t) => t.id !== id);
  try { localStorage[LOCAL] = JSON.stringify(themes.local); } catch {}
  if (themes.current === id) useTheme('dark');
}

// The agent's themes folder, shared by everyone using this node. In the web build
// the agent serves this page; in the extension it listens on the same host.
import { AGENT_PORT } from './connect';
const agentBase = () => (location.port === String(AGENT_PORT) || location.pathname.startsWith('/easyvisor/') ? '' : `https://${location.hostname}:${AGENT_PORT}`) + '/easyvisor/v1/themes';

export async function loadAgentThemes() {
  try {
    const r = await fetch(agentBase(), { credentials: 'include' });
    if (!r.ok) throw new Error();
    const list = (await r.json()) as { id: string; theme: ThemeFile }[];
    themes.agent = list.filter((x) => SAFE_ID.test(x.id)).flatMap((x) => { const v = validate(x.theme); return v.theme ? [{ ...v.theme, id: 'agent-' + x.id, source: 'agent' as const }] : []; });
    themes.agentOk = true;
  } catch { themes.agent = []; themes.agentOk = false; }
  applyTheme();
}

/** Saves a theme to the agent's folder; needs a Proxmox user allowed to change the system (Sys.Modify). */
export async function uploadTheme(f: ThemeFile, token: string): Promise<string | null> {
  const id = slug(f.name);
  const r = await fetch(`${agentBase()}/${id}`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', CSRFPreventionToken: token }, body: JSON.stringify(f) });
  if (!r.ok) return (await r.text().catch(() => '')) || `The agent refused (${r.status}).`;
  await loadAgentThemes();
  return null;
}
export async function deleteAgentTheme(id: string, token: string): Promise<string | null> {
  const r = await fetch(`${agentBase()}/${id.replace(/^agent-/, '')}`, { method: 'DELETE', credentials: 'include', headers: { CSRFPreventionToken: token } });
  if (!r.ok) return (await r.text().catch(() => '')) || `The agent refused (${r.status}).`;
  if (themes.current === id) useTheme('dark');
  await loadAgentThemes();
  return null;
}

/** A theme as a file to download and share. */
export function exportTheme(t: Theme | ThemeFile) {
  const f: ThemeFile = { name: t.name, description: t.description, tokens: t.tokens };
  saveText(slug(t.name) + '.json', JSON.stringify(f, null, 2) + '\n', 'application/json');
}
