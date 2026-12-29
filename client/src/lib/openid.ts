// Signing in through an OpenID realm. The browser leaves for the provider's
// page and comes back to the address we named, with a one-time code that
// Proxmox trades for a login:
//   1. startOpenId: Proxmox gives the provider's address, and we go there
//   2. takeReturn: as the page loads again, take the answer out of the address
//   3. finishOpenId: hand the answer to Proxmox
// The node remembers the sign-in it started, so all of it runs on one node.
import { openidLogin, openidUrl, type SignInResult } from './api';

const KEY = 'ev_openid';
/** What this tab remembers while it is away at the provider. */
type Started = { state: string; realm: string; redirect: string; hash: string };
export type Return = { realm: string; redirect: string; code: string; state: string } | { realm: string; error: string };

/**
 * Where the provider sends people back to; it has to be on the provider's list of allowed addresses.
 * The extension uses the standard page's own, which is there already if that page can sign in.
 */
export function returnAddress(ext = !!document.getElementById('easyvisor-host')): string {
  return ext ? location.origin : location.origin + location.pathname.replace(/index\.html$/, '');
}

/** Go to the provider. Resolves with what went wrong, or null when the browser is on its way. */
export async function startOpenId(realm: string, path: string): Promise<string | null> {
  const ext = !!document.getElementById('easyvisor-host');
  const redirect = returnAddress(ext);
  const r = await openidUrl(realm, redirect);
  if ('error' in r) return r.error;
  const u = URL.canParse(r.url) ? new URL(r.url) : null;
  const state = u?.searchParams.get('state');
  if (!u || !/^https?:$/.test(u.protocol) || !state) return "Proxmox gave an address for this realm that can't be used. Check the realm's settings.";
  const started: Started = { state, realm, redirect, hash: ext ? '#easyvisor' : '#/' + path };
  sessionStorage.setItem(KEY, JSON.stringify(started));
  location.assign(u.href);
  return null;
}

let back: Return | null = null;
/** The provider's answer, if this page load brought one. */
export const returned = () => back;

/**
 * Take the provider's answer out of the address, before anything else reads it: a code works once.
 * Only an answer to a sign-in from this tab counts. Otherwise a link could sign you in to someone else's account.
 * On the standard page, any other answer belongs to that page and stays.
 */
export function takeReturn(ext: boolean): void {
  const q = new URLSearchParams(location.search);
  const state = q.get('state'), code = q.get('code'), error = q.get('error');
  if (!state || !(code || error)) return;
  const started: Started | null = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
  const ours = started?.state === state;
  if (!ours && ext) return;
  history.replaceState(null, '', location.pathname + (ours ? started.hash : location.hash));
  if (!ours) back = { realm: '', error: "That sign-in didn't start in this tab. Sign in here instead." };
  else {
    sessionStorage.removeItem(KEY);
    const { realm, redirect } = started;
    back = code ? { realm, redirect, code, state } : { realm, error: refusal(error!, q.get('error_description')) };
  }
}

function refusal(error: string, description: string | null): string {
  if (error === 'access_denied') return 'The sign-in was cancelled or refused on the other page.';
  return `The sign-in page reported a problem: ${description || error}`;
}

/** Finish the sign-in this page load brought back. */
export async function finishOpenId(): Promise<SignInResult> {
  const b = back;
  back = null;
  if (!b) return { ok: false, error: '' };
  return 'error' in b ? { ok: false, error: b.error } : openidLogin(b.code, b.state, b.redirect);
}
