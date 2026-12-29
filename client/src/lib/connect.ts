// The extension's allowlist and its Connect flow. The
// extension ignores every site that isn't on the list. A
// site is added only when the user connects to it and every check passes:
//   1. it's a Proxmox VE server (realm list in Proxmox's format, stock UI page)
//   2. the agent is looked for on the same host (optional; records the mode)
//   3. the user holds a valid Proxmox login for it
//   4. the browser grants access to that address only (Chrome's own prompt)
// Then the site is saved (never the ticket) and content scripts are
// registered for that address alone.

export const AGENT_PORT = 8010;

/** What the one-off check in the current tab found. Filled in by `probePage`. */
export interface Probe {
  origin: string;
  hostname: string;
  protocol: string;
  title: string;
  hasPveObjects: boolean;
  realms: unknown;
  signedIn: boolean;
  user: string | null;
  agent: { mode?: string; version?: string; features?: string[] } | null;
}

export type Verdict =
  | { ok: false; step: 'https' | 'proxmox' | 'login'; message: string }
  | { ok: true; mode: 'client' | 'enhanced' | 'replacement'; agentVersion?: string; features: string[]; user: string };

/** Decide from a probe whether the site may be added. Pure, so it can be tested. */
export function assess(p: Probe): Verdict {
  if (p.protocol !== 'https:') return { ok: false, step: 'https', message: 'Easyvisor only connects to servers over HTTPS.' };
  const realmsOk = Array.isArray(p.realms) && p.realms.length > 0 && p.realms.every((r) => r && typeof r === 'object' && 'realm' in r && 'type' in r);
  const stockUi = p.hasPveObjects || /Proxmox Virtual Environment/.test(p.title);
  if (!realmsOk || !stockUi)
    return { ok: false, step: 'proxmox', message: realmsOk ? "This page isn't the Proxmox VE web interface. Open the server's main page and try again." : "This doesn't look like a Proxmox VE server." };
  if (!p.signedIn || !p.user) return { ok: false, step: 'login', message: 'Sign in to this server first, then check again.' };
  const mode = p.agent?.mode === 'replacement' ? 'replacement' : p.agent ? 'enhanced' : 'client';
  return { ok: true, mode, agentVersion: p.agent?.version, features: p.agent?.features ?? [], user: p.user };
}

/**
 * Runs inside the current tab (chrome.scripting.executeScript, main world)
 * with the page's own address and cookies. It must be self-contained: it's
 * serialized and sent to the page, so it can't use anything from this file.
 */
export async function probePage(agentPort: number): Promise<Probe> {
  const json = async (url: string, init?: RequestInit) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4000);
    try {
      const r = await fetch(url, { ...init, signal: ctl.signal });
      return { status: r.status, body: await r.json().catch(() => null) };
    } catch {
      return { status: 0, body: null };
    } finally {
      clearTimeout(t);
    }
  };
  const realms = await json('/api2/json/access/domains', { credentials: 'omit' });
  const perms = await json('/api2/json/access/permissions', { credentials: 'same-origin' });
  const cookie = document.cookie.match(/(?:^|;\s*)PVEAuthCookie=([^;]+)/);
  const user = cookie ? decodeURIComponent(cookie[1]).split(':')[1] ?? null : null;
  const hello = await json(`https://${location.hostname}:${agentPort}/easyvisor/v1/hello`, { credentials: 'omit' });
  const w = window as unknown as { PVE?: unknown; Ext?: unknown };
  return {
    origin: location.origin,
    hostname: location.hostname,
    protocol: location.protocol,
    title: document.title,
    hasPveObjects: !!(w.PVE && w.Ext),
    realms: realms.body?.data ?? null,
    signedIn: perms.status === 200,
    user,
    agent: hello.status === 200 && hello.body && typeof hello.body === 'object' ? hello.body : null,
  };
}

// ---- The allowlist (extension storage) ------------------------------------------

export interface Site {
  origin: string;
  hostname: string;
  mode: 'client' | 'enhanced' | 'replacement';
  agentVersion?: string;
  features: string[];
  addedBy: string;
  addedAt: number;
  checkedAt: number;
}

/** Address patterns the browser permission covers for a site: the page itself and the agent's port. */
export function originsFor(origin: string, hostname: string): string[] {
  return [`${origin}/*`, `https://${hostname}:${AGENT_PORT}/*`];
}

/** A stable content-script id per site. */
export function scriptId(origin: string): string {
  // every other character by its code: a-b.com and a.b.com must not share an id
  return 'ev-' + origin.replace(/[^a-z0-9]/gi, (c) => `_${c.charCodeAt(0).toString(16)}_`);
}

export async function loadSites(): Promise<Record<string, Site>> {
  const r = await chrome.storage.local.get('sites');
  return (r.sites as Record<string, Site>) ?? {};
}

async function saveSites(sites: Record<string, Site>) {
  await chrome.storage.local.set({ sites });
}

/** Must be called straight from a click (Chrome only shows its prompt then). */
export async function requestAccess(origin: string, hostname: string): Promise<boolean> {
  return chrome.permissions.request({ origins: originsFor(origin, hostname) });
}

async function unregister(origin: string) {
  // by address, so that scripts registered by an earlier version under other ids go too
  const old = (await chrome.scripting.getRegisteredContentScripts()).filter((s) => s.matches?.includes(`${origin}/*`)).map((s) => s.id);
  if (old.length) await chrome.scripting.unregisterContentScripts({ ids: old });
}

export async function addSite(probe: Probe, v: Extract<Verdict, { ok: true }>): Promise<void> {
  const sites = await loadSites();
  const now = Date.now();
  sites[probe.origin] = { origin: probe.origin, hostname: probe.hostname, mode: v.mode, agentVersion: v.agentVersion, features: v.features, addedBy: v.user, addedAt: sites[probe.origin]?.addedAt ?? now, checkedAt: now };
  await saveSites(sites);
  await unregister(probe.origin);
  // Main world, from the start of loading. The app is big, so only the page itself gets it (src/content/main.ts);
  // the frames, which are consoles, get the small watcher (src/content/console.ts).
  const id = scriptId(probe.origin), common = { matches: [`${probe.origin}/*`], runAt: 'document_start', world: 'MAIN', persistAcrossSessions: true } as const;
  await chrome.scripting.registerContentScripts([
    { ...common, matches: [...common.matches], id: id + '-console', js: ['console.js'], allFrames: true },
    { ...common, matches: [...common.matches], id, js: ['content.js'], allFrames: false }]);
}

export async function removeSite(site: Site): Promise<void> {
  const sites = await loadSites();
  delete sites[site.origin];
  await saveSites(sites);
  await unregister(site.origin);
  // another site on the same host still needs the agent's port
  const used = new Set(Object.values(sites).flatMap((s) => originsFor(s.origin, s.hostname)));
  await chrome.permissions.remove({ origins: originsFor(site.origin, site.hostname).filter((o) => !used.has(o)) }).catch(() => false);
}
