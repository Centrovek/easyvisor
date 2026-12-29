// The rules behind two-factor, realms and roles: what gets sent, and what to
// ask or refuse first so nobody locks themselves out. Pure, so it can be tested.
import type { DialogSpec, Fact } from './confirm.svelte';

export const realmOf = (userid: string) => userid.slice(userid.lastIndexOf('@') + 1);
export const isRoot = (userid: string) => userid === 'root@pam';
const on = (x: unknown) => x === true || Number(x) === 1;
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const some = (l: string[], max = 6) => l.slice(0, max).join(', ') + (l.length > max ? ` and ${l.length - max} more` : '');

/** Parse "a=1,b=2" (or an object Proxmox already parsed). */
export function props(s: unknown): Record<string, string> {
  if (s && typeof s === 'object') return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, String(v)]));
  return Object.fromEntries(String(s ?? '').split(',').filter(Boolean).map((x) => { const i = x.indexOf('='); return i < 0 ? ['type', x] : [x.slice(0, i), x.slice(i + 1)]; }));
}
const joinProps = (o: Record<string, string>) => Object.entries(o).filter(([, v]) => v !== '').map(([k, v]) => `${k}=${v}`).join(',');

// ---- two-factor --------------------------------------------------------------

export type TfaEntry = { id: string; type: string; description?: string; created?: number; enable?: boolean | number };
export const TFA_NAME: Record<string, string> = { totp: 'Authenticator app', webauthn: 'Security key', recovery: 'Recovery keys', yubico: 'Yubico code', u2f: 'Old security key (U2F)' };
export const active = (l: TfaEntry[]) => l.filter((e) => e.enable === undefined || on(e.enable));

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
/** 160 random bits in base32, made in the browser. */
export const totpSecret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => B32[b & 31]).join('');
export function totpUri(userid: string, issuer: string, secret: string): string {
  const e = encodeURIComponent;
  return `otpauth://totp/${e(issuer)}:${e(userid)}?secret=${secret}&period=30&digits=6&algorithm=SHA1&issuer=${e(issuer)}`;
}

export const toB64url = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const fromB64url = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** Proxmox's registration challenge as the browser wants it, and the string to send back. */
export function keyCreateOptions(challenge: string): { text: string; options: CredentialCreationOptions } {
  const o = JSON.parse(challenge);
  const text: string = o.publicKey.challenge;
  o.publicKey.challenge = fromB64url(text);
  o.publicKey.user.id = fromB64url(o.publicKey.user.id);
  for (const c of o.publicKey.excludeCredentials ?? []) c.id = fromB64url(c.id);
  return { text, options: o };
}
export function keyCreated(c: PublicKeyCredential): string {
  const r = c.response as AuthenticatorAttestationResponse;
  return JSON.stringify({ id: c.id, type: c.type, rawId: toB64url(c.rawId), response: { attestationObject: toB64url(r.attestationObject), clientDataJSON: toB64url(r.clientDataJSON) } });
}
/** The same for signing in. Doesn't change the challenge, so a second try works. */
export function keyGetOptions(webauthn: any): { text: string; options: CredentialRequestOptions } {
  const pk = webauthn.publicKey;
  return { text: pk.challenge, options: { ...webauthn, publicKey: { ...pk, challenge: fromB64url(pk.challenge), allowCredentials: (pk.allowCredentials ?? []).map((c: any) => ({ ...c, id: fromB64url(c.id) })) } } };
}
export function keyAnswer(c: PublicKeyCredential, challenge: string): string {
  const r = c.response as AuthenticatorAssertionResponse;
  return JSON.stringify({ id: c.id, type: c.type, challenge, rawId: toB64url(c.rawId), response: { authenticatorData: toB64url(r.authenticatorData), clientDataJSON: toB64url(r.clientDataJSON), signature: toB64url(r.signature) } });
}

/** Whether these second factors are enough for a realm that demands one ("oath" or "yubico"; empty: it doesn't). */
export const meetsRealm = (need: string, l: TfaEntry[]) => !need || active(l).some((e) => (need === 'yubico' ? e.type === 'yubico' : e.type !== 'recovery'));

/** Before removing a second factor or turning it off. */
export function dropTfaDialog(userid: string, me: string, e: TfaEntry, all: TfaEntry[], need: string, how: 'remove' | 'off'): DialogSpec {
  const left = active(all).filter((x) => x.id !== e.id);
  const what = `${TFA_NAME[e.type] ?? e.type}${e.description ? ` “${e.description}”` : ''}`;
  const verb = how === 'remove' ? 'Remove' : 'Turn off';
  if (need && meetsRealm(need, all) && !meetsRealm(need, left))
    return { level: 'block', title: `${userid} needs this to sign in`, body: `The realm ${realmOf(userid)} only lets people in with a second factor, and this is the last one that counts. Add another first, or stop requiring it in the realm.` };
  const real = left.filter((x) => x.type !== 'recovery');
  const facts: Fact[] = [];
  if (e.type !== 'recovery' && !left.length) facts.push({ k: 'w', t: `${userid === me ? 'You' : userid} will sign in with only a password` });
  else if (e.type !== 'recovery' && !real.length) facts.push({ k: 'b', t: 'Only recovery keys are left: each sign-in uses one up, and without any there is no way in. Remove those too, or add another second factor.' });
  if (e.type === 'recovery' && real.length) facts.push({ k: 'w', t: 'Without recovery keys, a lost phone or key means no way in' });
  return { level: facts.some((f) => f.k === 'b') ? 'typed' : 'quick', title: `${verb} ${what}?`, body: how === 'remove' ? `It stops working for ${userid} right away.` : `${userid} can't sign in with it until it's turned on again.`, facts, name: userid, ok: verb, danger: how === 'remove' };
}

// ---- roles -------------------------------------------------------------------

export type Acl = { path: string; type: string; ugid: string; roleid: string };
export type Role = { roleid: string; privs?: string; special?: number | boolean };
export const privsOf = (r?: Role) => String(r?.privs ?? '').split(',').filter(Boolean);
const groupsOf = (u: any): string[] => (Array.isArray(u?.groups) ? u.groups : String(u?.groups ?? '').split(',').filter(Boolean));

/** Privileges by area, for the role editor. */
export function privGroups(all: string[]): [string, string[]][] {
  const NAMES: [string, RegExp][] = [['Guests', /^VM\./], ['Storage', /^Datastore\./], ['Nodes and cluster', /^Sys\./], ['Networks and devices', /^(SDN|Mapping)\./], ['Users, groups and pools', /^(User|Group|Realm|Permissions|Pool)\./]];
  const out = NAMES.map(([n, re]) => [n, all.filter((p) => re.test(p)).sort()] as [string, string[]]);
  const rest = all.filter((p) => !NAMES.some(([, re]) => re.test(p))).sort();
  return [...out, ['Other', rest] as [string, string[]]].filter(([, l]) => l.length);
}

export const roleCheck = (id: string, have: string[]) =>
  !/^[A-Za-z0-9._-]+$/.test(id) ? 'Letters, digits, . _ - only.' : /^pve/i.test(id) ? 'Names starting with PVE are kept for Proxmox’s own roles.' : have.includes(id) ? 'There is already a role with this name.' : undefined;

/** What a user could do before and can't after a role changes (`next`) or goes (null), over all their permissions. */
export function lostPrivs(me: string, users: any[], acl: Acl[], roles: Role[], roleid: string, next: string[] | null): string[] {
  if (isRoot(me)) return [];
  const mine = groupsOf(users.find((u) => u.userid === me));
  const held = acl.filter((a) => (a.type === 'user' && a.ugid === me) || (a.type === 'group' && mine.includes(a.ugid)));
  const lost = new Set<string>();
  // per path, so a privilege kept elsewhere doesn't hide one lost here
  for (const path of new Set(held.filter((a) => a.roleid === roleid).map((a) => a.path))) {
    const kept = new Set(held.filter((a) => a.path === path).flatMap((a) => (a.roleid === roleid ? next ?? [] : privsOf(roles.find((r) => r.roleid === a.roleid)))));
    for (const p of privsOf(roles.find((r) => r.roleid === roleid))) if (!kept.has(p)) lost.add(p);
  }
  return [...lost].sort();
}

/** Before saving a changed role, or deleting it (`next` null). */
export function roleDialog(me: string, users: any[], acl: Acl[], roles: Role[], roleid: string, next: string[] | null): DialogSpec {
  const role = roles.find((r) => r.roleid === roleid);
  const used = acl.filter((a) => a.roleid === roleid);
  const mine = lostPrivs(me, users, acl, roles, roleid, next);
  if (next === null && role?.special) return { level: 'block', title: `${roleid} is built in`, body: 'Proxmox’s own roles can’t be deleted.' };
  if (mine.includes('Permissions.Modify'))
    return { level: 'block', title: 'This would lock you out', body: `Your own right to manage permissions comes from ${roleid}, so you couldn't undo this. Give yourself another role first, or do it as root@pam.` };
  const gone = privsOf(role).filter((p) => !(next ?? []).includes(p));
  const facts: Fact[] = [];
  if (used.length) facts.push({ k: 'w', t: `Used by ${some([...new Set(used.map((a) => `${a.ugid} on ${a.path}`))])}` });
  else facts.push({ t: 'Nobody uses it' });
  if (mine.length) facts.push({ k: 'w', t: `You lose ${some(mine)} yourself` });
  if (next === null) return { level: used.length ? 'typed' : 'quick', danger: true, title: `Delete role ${roleid}?`, body: used.length ? 'Everyone who has it loses what it allows, right away.' : "This can't be undone.", facts, name: roleid, ok: 'Delete' };
  if (!gone.length || !used.length) return { level: 'none', title: '' };
  return { level: 'quick', title: `Take ${plural(gone.length, 'privilege')} out of ${roleid}?`, body: `${some(gone)}. It applies right away.`, facts, ok: 'Save' };
}

// ---- realms ------------------------------------------------------------------

export type RealmType = 'pam' | 'pve' | 'ldap' | 'ad' | 'openid';
export const REALM_NAME: Record<string, string> = { pam: 'Linux users', pve: 'Proxmox VE users', ldap: 'LDAP', ad: 'Active Directory', openid: 'OpenID Connect' };
export const canSync = (type: string) => type === 'ldap' || type === 'ad';

const DIR = ['server1', 'server2', 'port', 'mode', 'verify', 'capath', 'bind_dn', 'filter', 'group_dn', 'group_filter', 'group_name_attr', 'user_classes', 'group_classes'];
const KEYS: Record<RealmType, string[]> = {
  pam: [], pve: [],
  ldap: ['base_dn', 'user_attr', ...DIR],
  ad: ['domain', 'case-sensitive', ...DIR],
  openid: ['issuer-url', 'client-id', 'username-claim', 'autocreate', 'scopes', 'prompt', 'acr-values', 'audiences', 'query-userinfo', 'groups-claim', 'groups-autocreate', 'groups-overwrite'],
};
/** Yes/no settings and Proxmox's defaults for them. */
const BOOL: Record<string, number> = { default: 0, verify: 0, 'case-sensitive': 1, autocreate: 0, 'query-userinfo': 1, 'groups-autocreate': 0, 'groups-overwrite': 0 };
const DEFAULT: Record<string, string> = { mode: 'ldap' };
/** Never read back into a form or shown: empty means "leave as it is". */
const SECRET: Partial<Record<RealmType, string>> = { ldap: 'password', ad: 'password', openid: 'client-key' };

export const realmBool = (key: string, old?: any) => (old?.[key] === undefined ? !!BOOL[key] : on(old[key]));
export const realmMode = (old?: any) => old?.mode ?? (on(old?.secure) ? 'ldaps' : 'ldap');
export const realmTfa = (tfa: unknown) => { const t = props(tfa).type ?? ''; return t === 'totp' ? 'oath' : t; };

/** The realm's two-factor setting from the form, or '' for none. An empty Yubico key keeps the old one. */
export function tfaSetting(v: Record<string, string>, old?: unknown): string {
  const o = props(old);
  if (v.tfa === 'oath') return joinProps({ type: 'oath', step: v.tfa_step && v.tfa_step !== '30' ? v.tfa_step : '', digits: v.tfa_digits && v.tfa_digits !== '6' ? v.tfa_digits : '' });
  if (v.tfa === 'yubico') return joinProps({ type: 'yubico', id: v.tfa_id ?? '', key: v.tfa_key || (o.type === 'yubico' ? o.key ?? '' : ''), url: v.tfa_url ?? '' });
  return '';
}

/** What to send to create a realm (no `old`) or change one: only what differs, and what to clear. */
export function realmChanges(type: RealmType, v: Record<string, string>, old?: any): { set: Record<string, string | number>; del: string[] } {
  const set: Record<string, string | number> = {}; const del: string[] = [];
  for (const k of ['comment', 'default', ...KEYS[type]]) {
    if (!(k in v)) continue; // not on the form just now: leave it alone
    if (k in BOOL) { const b = v[k] ? 1 : 0; if (b !== (realmBool(k, old) ? 1 : 0)) set[k] = b; continue; }
    const now = v[k].trim(); const was = k === 'mode' ? realmMode(old) : String(old?.[k] ?? DEFAULT[k] ?? '');
    if (now === was) continue;
    if (now) set[k] = now; else if (old?.[k] !== undefined) del.push(k);
  }
  if ('mode' in set && old?.secure !== undefined) del.push('secure');
  const secret = SECRET[type];
  if (secret && v[secret]) set[secret] = v[secret];
  else if (secret === 'password' && del.includes('bind_dn')) del.push('password');
  if ('sync_email' in v) {
    const { email, firstname, lastname, ...other } = props(old?.sync_attributes);
    const next = joinProps({ email: v.sync_email.trim(), firstname: v.sync_firstname?.trim() ?? '', lastname: v.sync_lastname?.trim() ?? '', ...other });
    const was = joinProps({ email: email ?? '', firstname: firstname ?? '', lastname: lastname ?? '', ...other });
    if (next !== was) { if (next) set.sync_attributes = next; else del.push('sync_attributes'); }
  }
  if ('tfa' in v) {
    const next = tfaSetting(v, old?.tfa);
    const was = old?.tfa ? tfaSetting({ tfa: realmTfa(old.tfa), ...Object.fromEntries(Object.entries(props(old.tfa)).map(([k, x]) => ['tfa_' + k, x])) }, old.tfa) : '';
    if (next !== was) { if (next) set.tfa = next; else if (old?.tfa !== undefined) del.push('tfa'); }
  }
  return { set, del };
}

/** Before a realm starts to demand a second factor. */
export function requireTfaDialog(realm: string, need: 'oath' | 'yubico', me: string, users: any[], tfa: { userid: string; entries?: TfaEntry[] }[] | null): DialogSpec {
  const has = (u: string) => meetsRealm(need, tfa?.find((t) => t.userid === u)?.entries ?? []);
  const mine = realmOf(me) === realm;
  if (tfa === null) return { level: 'block', title: 'Can’t check who has a second factor', body: 'Proxmox didn’t say who has one, and anyone without one couldn’t sign in again. Try again, or do it as root@pam.' };
  if (mine && need === 'oath' && !has(me)) return { level: 'block', title: 'This would lock you out', body: `You sign in through ${realm} and have no second factor yet. Add one for yourself first.` };
  const without = users.filter((u) => u.enable !== 0 && realmOf(u.userid) === realm && !has(u.userid)).map((u) => u.userid);
  const facts: Fact[] = without.length ? [{ k: 'b', t: `Can't sign in until they have one: ${some(without)}` }] : [{ t: 'Everyone in it already has one' }];
  // a Yubico key can only be registered once its realm asks for one
  if (mine && need === 'yubico' && !has(me)) facts.push({ k: 'b', t: 'That includes you: register your own key now, before you sign out' });
  return { level: without.length ? 'typed' : 'quick', danger: !!without.length, title: `Require a second factor in ${realm}?`, body: 'People in this realm can then only sign in with one.', facts, name: realm, ok: 'Require it' };
}

export function deleteRealmDialog(r: { realm: string; type: string }, me: string, users: any[]): DialogSpec {
  if (r.type === 'pam' || r.type === 'pve') return { level: 'block', title: `${r.realm} is built in`, body: 'Proxmox needs this realm, so it can’t be deleted.' };
  if (realmOf(me) === r.realm) return { level: 'block', title: 'This would lock you out', body: `You are signed in through ${r.realm}. Sign in from another realm, such as root@pam, to delete it.` };
  const n = users.filter((u) => realmOf(u.userid) === r.realm).map((u) => u.userid);
  return { level: 'typed', danger: true, title: `Delete realm ${r.realm}?`, body: 'Its settings go, including the stored password or key. The user entries stay, but those people can’t sign in.', name: r.realm, ok: 'Delete', facts: n.length ? [{ k: 'w', t: `${plural(n.length, 'user')} can't sign in any more: ${some(n)}` }] : [{ t: 'No users in it' }] };
}

/** Sync options as the API takes them. */
export function syncParams(v: Record<string, string>) {
  const gone = ['entry', 'acl', 'properties'].filter((k) => v['rv_' + k]).join(';');
  return { scope: v.scope || 'both', 'enable-new': v.enable_new ? 1 : 0, 'remove-vanished': gone || 'none' };
}
/** The form values for saved sync options. */
export function syncValues(s: unknown): Record<string, string> {
  const o = props(s); const gone = String(o['remove-vanished'] ?? '').split(';');
  return { scope: o.scope || 'both', enable_new: o['enable-new'] === undefined || on(o['enable-new']) ? '1' : '', rv_entry: gone.includes('entry') ? '1' : '', rv_acl: gone.includes('acl') ? '1' : '', rv_properties: gone.includes('properties') ? '1' : '' };
}

/** The security key settings: what is wrong with a domain for the address in use, if anything. */
export function rpIdProblem(id: string, hostname: string): string | undefined {
  if (/^[\d.]+$/.test(id) || id.includes(':')) return 'Browsers need a domain name here, not an IP address.';
  return hostname === id || hostname.endsWith('.' + id) ? undefined : `You opened this page at ${hostname}, which isn't part of ${id}, so keys wouldn't work here.`;
}
