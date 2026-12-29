// The forms for sign-in realms (add, edit, sync, schedules) and the security
// key settings. What gets sent and what is refused first is in lib/access.ts.
// Passwords and keys Proxmox holds are never put back into a form.
import { returnAddress } from './openid';
import { get, opt, write, waitTask, taskOk, currentTicket, ticketUser } from './api';
import { ask } from './confirm.svelte';
import { openForm, type Field, type Opt, type Vals } from './form.svelte';
import { props, realmOf, realmBool, realmMode, realmTfa, realmChanges, requireTfaDialog, deleteRealmDialog, syncParams, syncValues, rpIdProblem, active, REALM_NAME, type RealmType, type TfaEntry } from './access';

const enc = encodeURIComponent;
export const me = () => ticketUser(currentTicket() ?? '');
const users = async () => await get<any[]>('/access/users?full=1');
export const allTfa = () => opt<{ userid: string; entries?: TfaEntry[] }[]>('/access/tfa');
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const number = (min: number, max: number) => (x: string) => (/^\d+$/.test(x) && +x >= min && +x <= max ? undefined : `A whole number from ${min} to ${max}.`);
const flag = (b: boolean) => (b ? '1' : '');

function realmFields(is: (v: Vals, ...t: RealmType[]) => boolean, o?: any): Field[] {
  const dir = (v: Vals) => is(v, 'ldap', 'ad');
  const oid = (v: Vals) => is(v, 'openid');
  const s = (k: string) => String(o?.[k] ?? '');
  const tfa = props(o?.tfa); const at = props(o?.sync_attributes);
  return [
    { k: 'server1', label: 'Server', req: true, show: dir, def: s('server1'), placeholder: 'ldap.example.com' },
    { k: 'server2', label: 'Second server', show: dir, def: s('server2'), help: 'Used when the first is down' },
    { k: 'domain', label: 'Domain', req: true, show: (v) => is(v, 'ad'), def: s('domain'), placeholder: 'example.com' },
    { k: 'base_dn', label: 'Where users are (base DN)', req: true, show: (v) => is(v, 'ldap'), def: s('base_dn'), placeholder: 'ou=people,dc=example,dc=com' },
    { k: 'user_attr', label: 'User name attribute', req: true, show: (v) => is(v, 'ldap'), def: s('user_attr') || 'uid' },
    { k: 'mode', label: 'Encryption', type: 'select', show: dir, def: o ? realmMode(o) : 'ldaps', options: [['ldaps', 'LDAPS'], ['ldap+starttls', 'STARTTLS'], ['ldap', 'none (passwords cross the network readable)']] },
    { k: 'verify', label: "Check the server's certificate", type: 'check', show: (v) => dir(v) && v.mode !== 'ldap', def: flag(o ? realmBool('verify', o) : true) },
    { k: 'port', label: 'Port', show: dir, def: s('port'), placeholder: 'default', check: number(1, 65535) },
    { k: 'bind_dn', label: 'Sign in to it as', show: dir, def: s('bind_dn'), placeholder: 'cn=proxmox,dc=example,dc=com', help: 'An account that may read users. Empty: anonymous', wide: true },
    { k: 'password', label: "That account's password", type: 'password', show: (v) => dir(v) && !!v.bind_dn, help: o?.bind_dn ? 'Empty: keep the stored one' : undefined },
    { k: 'issuer-url', label: 'Issuer URL', req: true, show: oid, def: s('issuer-url'), placeholder: 'https://auth.example.com/realms/home', wide: true, help: `At the provider, allow people to be sent back to ${returnAddress()}, and the same address on each other node they use`, check: (x) => (/^https?:\/\/\S+$/.test(x) ? undefined : 'A web address, starting with https://') },
    { k: 'client-id', label: 'Client ID', req: true, show: oid, def: s('client-id') },
    { k: 'client-key', label: 'Client secret', type: 'password', show: oid, help: o?.['client-key'] ? 'Empty: keep the stored one' : 'If the provider gave you one' },
    // Proxmox can't change this one later: user names would no longer match
    ...(o ? [] : [{ k: 'username-claim', label: 'User names come from', type: 'select', show: oid, options: [['', "the provider's ID (default)"], ['username', 'the user name'], ['email', 'the email address']], help: "Can't be changed later" } as Field]),
    { k: 'autocreate', label: 'Add people as users when they first sign in', type: 'check', show: oid, def: flag(realmBool('autocreate', o)), help: 'They can do nothing until you give them a role' },
    { k: 'tfa', label: 'Second factor', type: 'select', def: realmTfa(o?.tfa), show: (v) => !oid(v), options: [['', "each person's choice"], ['oath', 'required'], ['yubico', 'required: Yubico code']], help: "If required, people without one can't sign in" },
    { k: 'tfa_id', label: 'Yubico API ID', req: true, show: (v) => !oid(v) && v.tfa === 'yubico', def: tfa.id ?? '' },
    { k: 'tfa_key', label: 'Yubico API key', type: 'password', show: (v) => !oid(v) && v.tfa === 'yubico', help: tfa.key ? 'Empty: keep the stored one' : undefined, req: !tfa.key },
    { k: 'tfa_url', label: 'Yubico server', show: (v) => !oid(v) && v.tfa === 'yubico', def: tfa.url ?? '', placeholder: "Yubico's own", more: true },
    { k: 'tfa_step', label: 'Code changes every', unit: 's', show: (v) => !oid(v) && v.tfa === 'oath', def: tfa.step ?? '30', check: number(10, 3600), more: true },
    { k: 'tfa_digits', label: 'Digits in a code', show: (v) => !oid(v) && v.tfa === 'oath', def: tfa.digits ?? '6', check: number(6, 8), more: true },
    { k: 'comment', label: 'Name on the sign-in page', def: s('comment'), wide: true },
    { k: 'default', label: 'Pick this realm first on the sign-in page', type: 'check', def: flag(realmBool('default', o)) },
    // what a sync reads
    { k: 'sync_email', label: 'Email attribute', show: dir, def: at.email ?? '', placeholder: 'mail', more: true },
    { k: 'sync_firstname', label: 'First name attribute', show: dir, def: at.firstname ?? '', placeholder: 'givenName', more: true },
    { k: 'sync_lastname', label: 'Last name attribute', show: dir, def: at.lastname ?? '', placeholder: 'sn', more: true },
    { k: 'filter', label: 'Only users matching', show: dir, def: s('filter'), placeholder: '(memberof=…)', more: true },
    { k: 'user_classes', label: 'User classes', show: dir, def: s('user_classes'), placeholder: 'inetorgperson, posixaccount, person, user', more: true },
    { k: 'group_dn', label: 'Where groups are', show: dir, def: s('group_dn'), placeholder: 'same as users', more: true },
    { k: 'group_name_attr', label: 'Group name attribute', show: dir, def: s('group_name_attr'), placeholder: 'cn', more: true },
    { k: 'group_filter', label: 'Only groups matching', show: dir, def: s('group_filter'), more: true },
    { k: 'group_classes', label: 'Group classes', show: dir, def: s('group_classes'), placeholder: 'groupOfNames, group, univentionGroup, ipausergroup', more: true },
    { k: 'capath', label: 'CA certificates', show: (v) => dir(v) && v.mode !== 'ldap', def: s('capath'), placeholder: '/etc/ssl/certs', more: true },
    { k: 'case-sensitive', label: 'Upper and lower case matter in user names', type: 'check', show: (v) => is(v, 'ad'), def: flag(realmBool('case-sensitive', o)), more: true },
    { k: 'check', label: 'Try the connection before saving', type: 'check', show: dir, def: '1' },
    { k: 'scopes', label: 'Scopes', show: oid, def: s('scopes'), placeholder: 'email profile', more: true },
    { k: 'prompt', label: 'Prompt', show: oid, def: s('prompt'), placeholder: 'login, consent, select_account', more: true },
    { k: 'acr-values', label: 'ACR values', show: oid, def: s('acr-values'), more: true },
    { k: 'audiences', label: 'Extra audiences', show: oid, def: s('audiences'), more: true },
    { k: 'groups-claim', label: 'Groups come from', show: oid, def: s('groups-claim'), placeholder: 'not used', more: true },
    { k: 'groups-autocreate', label: "Add groups that don't exist yet", type: 'check', show: (v) => oid(v) && !!v['groups-claim'], def: flag(realmBool('groups-autocreate', o)), more: true },
    { k: 'groups-overwrite', label: "Replace a person's groups at each sign-in", type: 'check', show: (v) => oid(v) && !!v['groups-claim'], def: flag(realmBool('groups-overwrite', o)), more: true },
    { k: 'query-userinfo', label: "Ask the provider's userinfo page too", type: 'check', show: oid, def: flag(realmBool('query-userinfo', o)), more: true },
  ];
}

/** Ask first when a realm starts to demand a second factor; throws if the answer is no. */
async function checkTfa(realm: string, tfa: string, before: string) {
  if (!tfa || tfa === before) return;
  const [u, t] = await Promise.all([users(), allTfa()]);
  if (!(await ask(requireTfaDialog(realm, tfa as 'oath' | 'yubico', me(), u, t)))) throw new Error('Nothing was saved.');
}

export const addRealm = () => openForm({
  title: 'Add a sign-in realm', ok: 'Add realm',
  intro: 'Lets people sign in with accounts from another system. Being able to sign in gives no access by itself.',
  fields: [
    { k: 'type', label: 'Type', type: 'select', options: (['ldap', 'ad', 'openid'] as const).map((t) => [t, REALM_NAME[t]] as Opt) },
    { k: 'realm', label: 'Short name', req: true, help: 'The part after @ in user names', check: (x) => (/^[A-Za-z][A-Za-z0-9._-]{1,31}$/.test(x) ? undefined : '2 to 32 letters, digits, . _ or -, starting with a letter.') },
    ...realmFields((v, ...t) => t.includes(v.type as RealmType)),
  ],
  submit: async (v) => {
    const { set } = realmChanges(v.type as RealmType, v);
    await write('POST', '/access/domains', { realm: v.realm, type: v.type, ...set, ...(v.check ? { 'check-connection': 1 } : {}) });
  },
});

export async function editRealm(r: { realm: string; type: string }) {
  const path = `/access/domains/${enc(r.realm)}`;
  let o: any;
  try { o = await get(path); } catch (e) { return void ask({ level: 'block', title: `Couldn't read ${r.realm}`, body: msg(e) }); }
  const type = r.type as RealmType;
  openForm({
    title: `Edit realm ${r.realm}`, ok: 'Save',
    intro: REALM_NAME[type],
    warn: realmOf(me()) === r.realm && me() !== 'root@pam' && type !== 'pve' ? 'You sign in through this realm. Keep a way in from another one, such as root@pam, in case a change here breaks it.' : undefined,
    fields: realmFields((_, ...t) => t.includes(type), o),
    submit: async (v) => {
      const { set, del } = realmChanges(type, v, o);
      if (!Object.keys(set).length && !del.length) return;
      await checkTfa(r.realm, v.tfa ?? '', realmTfa(o.tfa));
      await write('PUT', path, { ...set, ...(del.length ? { delete: del.join(',') } : {}), ...(o.digest ? { digest: o.digest } : {}), ...(v.check ? { 'check-connection': 1 } : {}) });
    },
  });
}

export async function delRealm(r: { realm: string; type: string }) {
  try {
    if (!(await ask(deleteRealmDialog(r, me(), await users())))) return;
    await write('DELETE', `/access/domains/${enc(r.realm)}`);
  } catch (e) { ask({ level: 'block', title: `Couldn't delete ${r.realm}`, body: msg(e) }); }
}

// ---- syncing -----------------------------------------------------------------

const syncFields = (saved: unknown): Field[] => {
  const d = syncValues(saved);
  return [
    { k: 'scope', label: 'Copy', type: 'select', def: d.scope, options: [['both', 'users and groups'], ['users', 'users'], ['groups', 'groups']] },
    { k: 'enable_new', label: 'New users can sign in right away', type: 'check', def: d.enable_new },
    { k: 'rv_entry', label: 'Delete users and groups that are gone from the directory', type: 'check', def: d.rv_entry },
    { k: 'rv_acl', label: 'Delete the permissions of those that are gone', type: 'check', def: d.rv_acl },
    { k: 'rv_properties', label: 'Clear details that are gone from the directory', type: 'check', def: d.rv_properties, help: 'Also clears notes and emails typed in here' },
  ];
};

export async function syncRealm(r: { realm: string }) {
  const o = await opt<any>(`/access/domains/${enc(r.realm)}`);
  const own = realmOf(me()) === r.realm;
  openForm({
    title: `Sync ${r.realm}`, ok: 'Sync', intro: 'Copies users and groups from the directory. Passwords stay there.',
    warn: own ? 'You sign in through this realm. If the directory no longer lists you, deleting what is gone removes you too.' : undefined,
    fields: [...syncFields(o?.['sync-defaults-options']), { k: 'dry', label: 'Only show what would change', type: 'check', def: '1' }],
    submit: async (v) => {
      const p = syncParams(v);
      if (!v.dry && (v.rv_entry || v.rv_acl) && !(await ask({ level: 'quick', danger: true, title: `Sync ${r.realm} and delete what's gone?`, body: 'A wrong filter or an empty answer from the directory can remove many users at once. Look at a preview first if you haven’t.', ok: 'Sync' }))) throw new Error('Nothing was changed.');
      const upid = await write<string>('POST', `/access/domains/${enc(r.realm)}/sync`, { ...p, 'dry-run': v.dry ? 1 : 0 });
      const node = upid.split(':')[1];
      const st = await waitTask(node, upid, 600);
      const log = ((await opt<{ t: string }[]>(`/nodes/${node}/tasks/${enc(upid)}/log?limit=1000`)) ?? []).map((l) => l.t).join('\n');
      if (!taskOk(st)) throw new Error(st === 'timeout' ? 'Still running after 10 minutes; see Tasks.' : st);
      ask({ level: 'block', title: v.dry ? 'Preview: nothing was changed' : `${r.realm} is synced`, pre: log || 'The task wrote no log.' });
    },
  });
}

const WHEN = (x: string) => (x.trim().length <= 128 ? undefined : 'Too long.');
export type SyncJob = { id: string; realm: string; schedule: string; enabled?: number | boolean; scope?: string; 'remove-vanished'?: string; 'enable-new'?: number | boolean; comment?: string; 'next-run'?: number };
export const syncJobForm = (realm: string, j?: SyncJob) => openForm({
  title: j ? `Edit the sync schedule of ${realm}` : `Sync ${realm} on a schedule`, ok: j ? 'Save' : 'Add schedule',
  fields: [
    { k: 'schedule', label: 'When', req: true, def: j?.schedule ?? 'daily', help: 'Like hourly, daily, sun 03:00 or mon..fri 22:00', check: WHEN },
    { k: 'comment', label: 'Note', def: j?.comment ?? '' },
    ...syncFields(j),
    { k: 'enabled', label: 'On', type: 'check', def: flag(!j || j.enabled === undefined || Number(j.enabled) === 1) },
  ],
  submit: async (v) => {
    const p: Record<string, string | number> = { schedule: v.schedule.trim(), enabled: v.enabled ? 1 : 0, ...syncParams(v) };
    if (v.comment) p.comment = v.comment; else if (j?.comment) p.delete = 'comment';
    if (j) await write('PUT', `/cluster/jobs/realm-sync/${enc(j.id)}`, p);
    else await write('POST', `/cluster/jobs/realm-sync/realm-sync-${Date.now().toString(36)}`, { realm, ...p });
  },
});

// ---- security key settings ---------------------------------------------------

/** Where security keys work (the cluster's WebAuthn setting). Changing it can break keys already registered. */
export async function keySettings() {
  const [o, all] = await Promise.all([opt<any>('/cluster/options'), allTfa()]);
  const wa = props(o?.webauthn);
  const using = (all ?? []).filter((t) => active(t.entries ?? []).some((e) => e.type === 'webauthn')).map((t) => t.userid);
  openForm({
    title: 'Where security keys work', ok: 'Save',
    intro: 'A security key is tied to a domain name. Use a name that covers every address you open Proxmox at; it needs HTTPS with a certificate the browser trusts.',
    fields: [
      { k: 'id', label: 'Domain', req: true, def: wa.id || location.hostname, help: 'example.com covers pve1.example.com and pve2.example.com', check: (x) => rpIdProblem(x.trim(), location.hostname) },
      { k: 'rp', label: 'Name shown by the browser', req: true, def: wa.rp || 'Proxmox VE', check: (x) => (/[,=]/.test(x) ? 'No commas or equals signs.' : undefined) },
      { k: 'origin', label: 'Only at this address', def: wa.origin ?? '', placeholder: 'any node’s own address', help: `Like ${location.origin}`, wide: true, check: (x) => (/^https:\/\/[^\s,/]+$/.test(x) ? undefined : 'Like https://pve.example.com:8006, without a path.') },
    ],
    submit: async (v) => {
      const { id: _i, rp: _r, origin: _o, ...other } = wa;
      const next = Object.entries({ id: v.id.trim(), rp: v.rp.trim(), origin: v.origin.trim(), ...other }).filter(([, x]) => x).map(([k, x]) => `${k}=${x}`).join(',');
      if (using.length && (v.id.trim() !== wa.id || v.origin.trim() !== (wa.origin ?? '')) && !(await ask({ level: 'typed', danger: true, name: v.id.trim(), title: 'Change where keys work?', body: 'Keys already registered can stop working.', facts: [{ k: 'b', t: `Have one: ${using.join(', ')}` }, { k: 'w', t: 'Make sure they have another second factor or recovery keys first' }], ok: 'Change it' }))) throw new Error('Nothing was saved.');
      await write('PUT', '/cluster/options', { webauthn: next });
    },
  });
}
