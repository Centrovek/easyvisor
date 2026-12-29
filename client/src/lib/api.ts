// Talking to the Proxmox VE API.
//
// The extension and the node-served page run on the node's own address, so
// requests go to /api2/json on the same origin and the browser sends the
// PVEAuthCookie by itself.

import { tidy } from './answers';

export type Transport = (method: string, path: string, init: { headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; json: any }>;

let transport: Transport = async (method, path, init) => {
  const r = await fetch('/api2/json' + path, { method, credentials: 'same-origin', headers: init.headers, body: init.body, signal: init.signal });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};

export function setTransport(t: Transport) {
  transport = t;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/**
 * How long, in seconds, to wait for what can hang when Ceph or a storage does. Proxmox may never
 * answer then, and each request left open takes one of the browser's few connections to the node.
 */
export const PATIENCE = 10;

/** GET; throws ApiError on failure, and when there is no answer within `limit` seconds. */
export const get = async <T = any>(path: string, limit = 0): Promise<T> => (await getAll<T>(path, limit)).data;

/** GET with what Proxmox puts beside the data: `changes` (network changes not applied yet) and `total` (lines in a log). */
export async function getAll<T = any>(path: string, limit = 0): Promise<{ data: T; changes?: string; total?: number }> {
  const t = currentTicket();
  // Only the realm list works without a login; the sign-in box needs it.
  if (t === refused && path !== '/access/domains') throw new ApiError(401, `${path}: not signed in`);
  const r = await within(limit, (signal) => transport('GET', path, { headers: {}, signal })).catch((e) => { answered.forEach((f) => f(path, 0, '')); throw e; });
  if (r.status === 401) onSignedOut(t);
  answered.forEach((f) => f(path, r.status, r.json?.message ?? ''));
  if (r.status < 200 || r.status >= 300) throw new ApiError(r.status, `${path}: ${r.status} ${r.json?.message ?? ''}`.trim());
  return { ...r.json, data: tidy(path, r.json?.data) };
}

/** Give a request up after `limit` seconds (0: never). */
async function within<T>(limit: number, ask: (signal?: AbortSignal) => Promise<T>): Promise<T> {
  if (!limit) return ask();
  const stop = new AbortController();
  let t: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => { t = setTimeout(() => { no(new ApiError(0, `Timed out: no answer within ${limit} seconds.`)); stop.abort(); }, limit * 1000); });
  try { return await Promise.race([ask(stop.signal), late]); } finally { clearTimeout(t); }
}

const answered: Array<(path: string, status: number, message: string) => void> = [];
/** Hear how every GET was answered, for telling "there is none" from "you may not see it". */
export function onAnswer(f: (path: string, status: number, message: string) => void) { answered.push(f); }

/** GET that returns null instead of throwing, for optional data. */
export async function opt<T = any>(path: string, limit = 0): Promise<T | null> {
  try {
    return await get<T>(path, limit);
  } catch {
    return null;
  }
}

/**
 * Whether an answer says nothing about what was asked: the request got lost or went wrong. Ceph that
 * isn't set up is an answer, and so are something that doesn't exist and a call this Proxmox version
 * doesn't have.
 */
export const wentWrong = (status: number, message: string) => (status === 0 || status >= 500) && status !== 501 && !/not installed|not (fully )?(initialized|configured)|does not exist|no such/i.test(message);

const lastGood = new Map<string, { at: number; data: unknown }>();
const GOOD_FOR = 5 * 60000;
/**
 * Like `opt`, for what a page reads again and again: when a request goes wrong, the answer from
 * shortly before, so one failed request doesn't empty the page. Null when there is none; `unread`
 * (lib/rights.svelte.ts) then tells it from "there is none". Not for checks before an action.
 */
export async function kept<T = any>(path: string, limit = 0): Promise<T | null> {
  try {
    const data = await get<T>(path, limit);
    lastGood.set(path, { at: Date.now(), data });
    return data;
  } catch (e) {
    const old = lastGood.get(path);
    if (old && wentWrong(e instanceof ApiError ? e.status : 0, String((e as Error)?.message)) && Date.now() - old.at < GOOD_FOR) return old.data as T;
    lastGood.delete(path);
    return null;
  }
}

// ---- Login ticket and write token -------------------------------------------
// Proxmox wants a CSRFPreventionToken header on every write. The stock UI
// keeps it in memory, so we get our own by renewing the ticket: POST
// /access/ticket with the current ticket as the password needs no token.

let csrf: string | null = null;
/**
 * The login Proxmox last refused (null when there was none). Nothing is sent with it again: each
 * try would add an "authentication failure" to the node's log. A new login has another ticket.
 */
let refused: string | null | undefined;

export function currentTicket(): string | null {
  if (typeof document === 'undefined') return null; // unit tests
  const m = document.cookie.match(/(?:^|;\s*)PVEAuthCookie=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

export function ticketUser(ticket: string): string {
  return ticket.split(':')[1] ?? '';
}

function storeTicket(ticket: string) {
  document.cookie = 'PVEAuthCookie=' + encodeURIComponent(ticket) + '; path=/; samesite=lax' + (location.protocol === 'https:' ? '; secure' : '');
}

/** A list is sent as the same name several times, which is how Proxmox takes its array parameters. */
export type Params = Record<string, string | number | string[]>;
const form = (o: Params) => new URLSearchParams(Object.entries(o).flatMap(([k, v]) => [v].flat().map((x) => [k, String(x)]))).toString();
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };

export async function renew(): Promise<string> {
  const t = currentTicket();
  if (!t) {
    onSignedOut(t);
    throw new ApiError(401, 'Not signed in');
  }
  if (t === refused) throw new ApiError(401, 'Not signed in');
  const r = await transport('POST', '/access/ticket', { headers: FORM, body: form({ username: ticketUser(t), password: t }) });
  if (r.status !== 200 || !r.json?.data) {
    if (r.status === 401) onSignedOut(t);
    throw new ApiError(r.status, 'Could not renew the login');
  }
  storeTicket(r.json.data.ticket);
  csrf = r.json.data.CSRFPreventionToken;
  return csrf!;
}

/** A write (POST, PUT, DELETE). Returns the response data (often a task UPID). */
export async function write<T = any>(method: 'POST' | 'PUT' | 'DELETE', path: string, params?: Params): Promise<T> {
  if (currentTicket() === refused) throw new ApiError(401, 'Not signed in');
  const send = (token: string) => transport(method, path, { headers: { ...FORM, CSRFPreventionToken: token }, body: params ? form(params) : undefined });
  let r = await send(csrf ?? (await renew()));
  if (r.status === 401) r = await send(await renew());
  if (r.status < 200 || r.status >= 300) {
    const errs = r.json?.errors ? ' ' + JSON.stringify(r.json.errors) : '';
    throw new ApiError(r.status, `${r.status} ${r.json?.message ?? ''}${errs}`.trim());
  }
  if (!opensConsole(path)) afterWrite.forEach((f) => f());
  return r.json.data as T;
}
/** A request to Easyvisor's own web server. It takes the same login and write token as Proxmox's calls. */
export async function writeOwn<T = any>(path: string, body: object, signal?: AbortSignal): Promise<T> {
  if (currentTicket() === refused) throw new ApiError(401, 'Not signed in');
  const send = async (token: string) => {
    const r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', CSRFPreventionToken: token }, body: JSON.stringify(body), signal });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  let r = await send(csrf ?? (await renew()));
  if (r.status === 401) r = await send(await renew());
  if (r.status !== 200) throw new ApiError(r.status, r.json?.message || `The server answered ${r.status} without a reason.`);
  return r.json?.data as T;
}
/** Opening a console or shell changes nothing that a page shows. If it counted as a change, a page that opens one to load its data would load, and open one, forever. */
export const opensConsole = (path: string) => /\/(termproxy|vncproxy|vncshell|spiceproxy|spiceshell)$/.test(path);

/**
 * Send a file to a storage. XMLHttpRequest, because fetch can't report upload
 * progress. The file goes last: Proxmox reads the other fields first.
 */
export async function upload(path: string, fields: Record<string, string>, file: File, name: string, onProgress: (sent: number, total: number) => void, onStart: (abort: () => void) => void): Promise<string> {
  const token = await renew(); // a fresh login, since a big file can take a while
  const t = currentTicket();
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  fd.append('filename', file, name);
  const data = await new Promise<string>((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api2/json' + path);
    x.setRequestHeader('CSRFPreventionToken', token);
    x.responseType = 'json';
    x.upload.onprogress = (e) => onProgress(e.loaded, e.total);
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) return resolve(x.response?.data);
      if (x.status === 401) onSignedOut(t);
      const errs = x.response?.errors ? ' ' + JSON.stringify(x.response.errors) : '';
      reject(new ApiError(x.status, `${x.status} ${x.response?.message ?? x.statusText}${errs}`.trim()));
    };
    x.onerror = () => reject(new ApiError(0, 'The upload was cut off. The node may have refused it (no room in its /var/tmp, for example) or the connection dropped.'));
    x.onabort = () => reject(new ApiError(0, 'Upload stopped.'));
    onStart(() => x.abort());
    x.send(fd);
  });
  afterWrite.forEach((f) => f());
  return data;
}

const afterWrite = new Set<() => void>();
/** Run something after every successful write, and again when a task we waited for ends. Returns a function that stops it. */
export function onWrite(f: () => void): () => void {
  afterWrite.add(f);
  return () => { afterWrite.delete(f); };
}
/** `f`, run once `ms` after the last of several calls: a bulk action ends in many writes and tasks at once. */
export function settled(f: () => void, ms: number): () => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  return () => { clearTimeout(t); t = setTimeout(f, ms); };
}
/** Run `f` every `ms`; only every fourth time while the browser tab is hidden, and at once when it is shown again. Returns a function that stops it. */
export function poll(f: () => void, ms: number): () => void {
  let skipped = 0;
  const run = () => { skipped = 0; f(); };
  const t = setInterval(() => { if (document.hidden && skipped < 3) skipped++; else run(); }, ms);
  const shown = () => { if (!document.hidden && skipped) run(); };
  document.addEventListener('visibilitychange', shown);
  return () => { clearInterval(t); document.removeEventListener('visibilitychange', shown); };
}
/** Say that something changed outside a write of ours, so what's on screen reloads. */
export function changed() { afterWrite.forEach((f) => f()); }

/**
 * Wait for a task to finish; resolves with its exit status ('OK', 'WARNINGS: 1', an error, or 'timeout').
 * With `lostTries`, gives up with 'lost' once the server couldn't be reached at all that many times in a row.
 */
export async function waitTask(node: string, upid: string, timeoutS = 120, everyS = 1, lostTries = 0): Promise<string> {
  let lost = 0;
  for (let i = 0; i < timeoutS; i += everyS) {
    await new Promise((r) => setTimeout(r, everyS * 1000));
    const t = await get<{ status: string; exitstatus?: string }>(`/nodes/${node}/tasks/${encodeURIComponent(upid)}/status`)
      .then((x) => { lost = 0; return x; }, (e) => { lost = e instanceof ApiError ? 0 : lost + 1; return null; });
    if (lostTries && lost >= lostTries) return 'lost';
    if (t && t.status === 'stopped') {
      afterWrite.forEach((f) => f());
      return t.exitstatus ?? 'unknown';
    }
  }
  return 'timeout';
}

export const taskOk = (status: string | undefined) => !status || status === 'OK' || status.startsWith('WARNINGS');

// ---- Signing in ------------------------------------------------------------------

export type SignInResult = { ok: true } | { ok: false; error: string } | { ok: false; tfa: TfaChallenge };
/** What the account can use as its second step; `webauthn` is the browser's challenge. */
export type TfaChallenge = { totp: boolean; recovery: boolean; yubico: boolean; webauthn: any; ticket: string; user: string };

export async function signIn(user: string, password: string, realm: string): Promise<SignInResult> {
  const username = user.includes('@') ? user : `${user}@${realm}`;
  const r = await transport('POST', '/access/ticket', { headers: FORM, body: form({ username, password }) });
  if (r.status !== 200 || !r.json?.data) return { ok: false, error: r.status === 401 ? 'That user name or password is wrong.' : `Sign-in failed (${r.status}).` };
  const d = r.json.data;
  if (String(d.ticket).startsWith('PVE:!tfa!')) {
    let kinds: Record<string, any> = {};
    try {
      kinds = JSON.parse(decodeURIComponent(d.ticket.split(':')[1].slice(5)));
    } catch {
      /* unknown challenge */
    }
    const recovery = Array.isArray(kinds.recovery) ? kinds.recovery.length > 0 : !!kinds.recovery && kinds.recovery !== 'unavailable';
    if (!kinds.totp && !recovery && !kinds.yubico && !kinds.webauthn) return { ok: false, error: 'This account needs a second step Easyvisor doesn\'t know. Use the standard Proxmox page to sign in.' };
    return { ok: false, tfa: { totp: !!kinds.totp, recovery, yubico: !!kinds.yubico, webauthn: kinds.webauthn ?? null, ticket: d.ticket, user: username } };
  }
  storeTicket(d.ticket);
  csrf = d.CSRFPreventionToken;
  return { ok: true };
}

export async function finishTfa(user: string, challenge: string, kind: 'totp' | 'recovery' | 'yubico' | 'webauthn', answer: string): Promise<SignInResult> {
  const r = await transport('POST', '/access/ticket', { headers: FORM, body: form({ username: user, 'tfa-challenge': challenge, password: `${kind}:${answer}` }) });
  if (r.status !== 200 && r.status !== 401) return { ok: false, error: `The server couldn't check it (${r.status} ${r.json?.message ?? ''}`.trim() + '). Try again.' };
  if (r.status !== 200 || !r.json?.data) return { ok: false, error: kind === 'webauthn' ? "That key didn't work. Try again." : "That code didn't work. Try again." };
  storeTicket(r.json.data.ticket);
  csrf = r.json.data.CSRFPreventionToken;
  return { ok: true };
}

/** The provider's sign-in page for an OpenID realm, made to return to `redirect`. */
export async function openidUrl(realm: string, redirect: string): Promise<{ url: string } | { error: string }> {
  const r = await transport('POST', '/access/openid/auth-url', { headers: FORM, body: form({ realm, 'redirect-url': redirect }) });
  if (r.status === 200 && typeof r.json?.data === 'string') return { url: r.json.data };
  return { error: `Proxmox couldn't start this sign-in. ${r.json?.message?.trim() || `It answered ${r.status}.`}` };
}

/** Trade the provider's code for a login. Proxmox never says why it refuses one; only the node's log does. */
export async function openidLogin(code: string, state: string, redirect: string): Promise<SignInResult> {
  const r = await transport('POST', '/access/openid/login', { headers: FORM, body: form({ code, state, 'redirect-url': redirect }) });
  if (r.status !== 200 || !r.json?.data)
    return { ok: false, error: r.status === 401 ? "Proxmox didn't accept this sign-in. Your account may be missing or turned off here, or it took too long. The node's system log has the reason." : `Sign-in failed (${r.status}).` };
  storeTicket(r.json.data.ticket);
  csrf = r.json.data.CSRFPreventionToken;
  return { ok: true };
}

const signedOut: Array<() => void> = [];
/** Hear that the sign-in ended. Returns a function that stops it. */
export function onSignedOutDo(f: () => void): () => void {
  signedOut.push(f);
  return () => { signedOut.splice(signedOut.indexOf(f), 1); };
}
/**
 * Proxmox refused the login `sentWith`. It answers a refused request 3 seconds late, so the
 * answer can arrive after signing in again: a refusal of an older ticket says nothing then.
 */
function onSignedOut(sentWith: string | null) {
  if (sentWith !== currentTicket()) return;
  refused = sentWith;
  lastGood.clear(); // the next one to sign in may see less
  signedOut.forEach((f) => f());
}

/** Sign out here, and on the standard page, which uses the same cookie. Reloading drops everything this page still holds. */
export function signOut() {
  csrf = null;
  document.cookie = 'PVEAuthCookie=; path=/; max-age=0; samesite=lax' + (location.protocol === 'https:' ? '; secure' : '');
  location.reload();
}

/** Keep the login alive like the stock UI does: tickets last 2 hours. */
export function keepAlive() {
  setInterval(() => {
    if (currentTicket()) renew().catch(() => {});
  }, 10 * 60 * 1000);
}
