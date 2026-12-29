// Users, groups, API tokens, permissions and pools: the forms for adding and
// changing them.
import { get, opt, write } from './api';
import { allGuests, nodes } from './cluster.svelte';
import { guestCell, openForm, clean, ident, list, withSaved, type Field, type Opt } from './form.svelte';
import { on, once } from './optionforms';
import { tokenPolicy, type TokenPolicy } from './clusteroptions';

const enc = encodeURIComponent;
const truthy = (x: unknown) => x === true || +(x as any) === 1;

// ---- end dates --------------------------------------------------------------------

/** An end date as the form shows it, in the viewer's own time zone. */
export const dayOf = (t?: number) => { if (!t) return ''; const d = new Date(t * 1000), p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
/** The end of that day, in seconds; 0 means it never ends. A day that wasn't changed keeps its exact time. */
export const endOf = (day: string, old?: number) => (!day ? 0 : old && day === dayOf(old) ? old : Math.floor(new Date(`${day}T23:59:59`).getTime() / 1000));
const expiry = (t?: number): Field => ({ k: 'expire', label: 'Works until', type: 'date', def: dayOf(t), help: 'Empty: no end date' });

// ---- users and groups -------------------------------------------------------------

const groupOpts = (saved: string[] = []) => once(async () => withSaved(((await opt<any[]>('/access/groups')) ?? []).map((g): Opt => [g.groupid, g.comment ? `${g.groupid} (${g.comment})` : g.groupid]), saved));
const roleOpts = async (): Promise<Opt[]> => ((await opt<any[]>('/access/roles')) ?? []).map((r) => [r.roleid, r.roleid]);
/** Places a permission can apply to. */
const placeOpts = async (): Promise<Opt[]> => {
  const [pools, stor] = await Promise.all([opt<any[]>('/pools'), opt<any[]>('/storage')]);
  return [['/', 'whole cluster'], ['/vms', 'all guests'], ['/storage', 'all storage'], ['/nodes', 'all nodes'], ['/access', 'users and permissions'], ['/mapping', 'all resource mappings'], ['/sdn', 'all networks'],
    ...(pools ?? []).map((p): Opt => ['/pool/' + p.poolid, 'pool ' + p.poolid]), ...nodes().map((n): Opt => ['/nodes/' + n.node, 'node ' + n.node]),
    ...(stor ?? []).map((s): Opt => ['/storage/' + s.storage, 'storage ' + s.storage]), ...allGuests().map((g): Opt => [`/vms/${g.vmid}`, `${g.name} (${g.vmid})`])];
};

export const addUser = () => openForm({
  title: 'Add a user',
  intro: 'A cluster-wide user (Proxmox VE realm). Give them a role on part of the cluster now, or later.',
  fields: [
    { k: 'name', label: 'User name', req: true, check: (x) => (/^[A-Za-z0-9._-]+$/.test(x) ? undefined : 'Letters, digits, . _ - only.') },
    { k: 'password', label: 'Password', type: 'password', req: true, check: (x) => (x.length >= 8 ? undefined : 'At least 8 characters.') },
    { k: 'role', label: 'Can do', type: 'select', options: once(async () => [['', 'nothing yet'] as Opt, ...(await roleOpts())]) },
    { k: 'path', label: 'On', type: 'select', show: (v) => !!v.role, options: once(placeOpts) },
    { k: 'groups', label: 'Groups', type: 'multi', options: groupOpts(), more: true },
    { k: 'email', label: 'Email', more: true }, { ...expiry(), more: true },
    { k: 'comment', label: 'Note', more: true },
  ],
  submit: async (v) => {
    const userid = `${v.name}@pve`;
    await write('POST', '/access/users', clean({ userid, password: v.password, email: v.email, groups: v.groups, comment: v.comment, expire: endOf(v.expire) || '' }));
    if (v.role) await write('PUT', '/access/acl', { path: v.path || '/', roles: v.role, users: userid })
      .catch((e) => { throw new Error(`${userid} was created, but without the role: ${e instanceof Error ? e.message : e} Close this and use “Give a permission”.`); });
  },
});
export const editUser = (u: any) => openForm({
  title: `Edit ${u.userid}`, ok: 'Save',
  fields: [
    { k: 'enable', label: 'Can sign in', type: 'check', def: u.enable === undefined || truthy(u.enable) ? '1' : '' },
    expiry(+u.expire),
    { k: 'firstname', label: 'First name', def: u.firstname ?? '' },
    { k: 'lastname', label: 'Last name', def: u.lastname ?? '' },
    { k: 'email', label: 'Email', def: u.email ?? '' },
    { k: 'comment', label: 'Note', def: u.comment ?? '' },
    { k: 'groups', label: 'Groups', type: 'multi', def: String(u.groups ?? ''), options: groupOpts(list(u.groups)) },
  ],
  submit: async (v) => {
    const g = memberChange(list(u.groups), list(v.groups));
    await write('PUT', `/access/users/${enc(u.userid)}`, { enable: v.enable ? 1 : 0, expire: endOf(v.expire, +u.expire), email: v.email, firstname: v.firstname, lastname: v.lastname, comment: v.comment,
      ...(g.add.length || g.drop.length ? { groups: v.groups } : {}) });
  },
});

const userOpts = (saved: string[] = []) => once(async () => withSaved(((await opt<any[]>('/access/users')) ?? []).map((u): Opt => [u.userid, u.userid]), saved));
/** A group's members are saved on each user, so only the users that change are written. */
export async function setMembers(group: string, before: string[], after: string[]) {
  const changed = [...after.filter((u) => !before.includes(u)), ...before.filter((u) => !after.includes(u))];
  if (!changed.length) return;
  const users = await get<any[]>('/access/users?full=1');
  // a write replaces all of a user's groups, so never write one whose groups aren't known
  const lost = changed.filter((id) => !users.some((u) => u.userid === id));
  if (lost.length) throw new Error(`Couldn't read the groups of ${lost.join(', ')}, so the members weren't changed.`);
  for (const id of changed) {
    const now = String(users.find((u) => u.userid === id)?.groups ?? '').split(',').filter(Boolean);
    const next = after.includes(id) ? [...new Set([...now, group])] : now.filter((g) => g !== group);
    await write('PUT', `/access/users/${enc(id)}`, { groups: next.join(',') });
  }
}
export const addGroup = () => openForm({
  title: 'Add a group',
  fields: [{ k: 'groupid', label: 'Name', req: true, check: ident }, { k: 'comment', label: 'Note' }, { k: 'users', label: 'Members', type: 'multi', options: userOpts() }],
  submit: async (v) => {
    await write('POST', '/access/groups', clean({ groupid: v.groupid, comment: v.comment }));
    await setMembers(v.groupid, [], list(v.users)).catch((e) => { throw new Error(`The group was created, but without all its members: ${e instanceof Error ? e.message : e} Close this and edit the group.`); });
  },
});
export const editGroup = (g: any) => {
  const had = String(g.users ?? '').split(',').filter(Boolean);
  openForm({
    title: `Edit group ${g.groupid}`, ok: 'Save',
    fields: [{ k: 'comment', label: 'Note', def: g.comment ?? '', wide: true }, { k: 'users', label: 'Members', type: 'multi', def: had.join(','), options: userOpts(had) }],
    submit: async (v) => {
      if (v.comment !== (g.comment ?? '')) await write('PUT', `/access/groups/${enc(g.groupid)}`, { comment: v.comment });
      await setMembers(g.groupid, had, list(v.users));
    },
  });
};

// ---- API tokens -------------------------------------------------------------------

const tokenPath = (user: string, id: string) => `/access/users/${enc(user)}/token/${enc(id)}`;
const LIMIT: Field = { k: 'privsep', label: 'Limit it to its own permissions (recommended)', type: 'check', def: '1', help: 'Then give the token a role on what it needs' };
/** The cluster's rules for tokens (Cluster options). Proxmox enforces them; the forms only say so up front. */
const policy = async () => tokenPolicy((await opt<any>('/cluster/options'))?.['token-policy']);
/** The end of the chosen day, but never past the longest lifetime, less a little for clocks that differ. */
export const tokenEnd = (day: string, max: number, old?: number, now = Date.now() / 1000) => {
  const end = endOf(day, old);
  return max && end && end !== old ? Math.min(end, Math.floor(now + max - Math.min(300, max / 2))) : end;
};
const until = (p: TokenPolicy, t?: number): Field => {
  const last = p.max ? dayOf(Date.now() / 1000 + p.max) : '';
  return { ...expiry(t), req: !t && p.expiry && !p.fill, check: (x) => (last && x > last && x !== dayOf(t) ? `${last} at the latest.` : undefined),
    help: p.fill ? `Empty: the longest time allowed, until ${last}` : last ? `${last} at the latest` : p.expiry ? 'An end date is required' : 'Empty: no end date' };
};
export async function addToken() {
  const p = await policy();
  openForm({
    title: 'Add an API token',
    intro: 'For apps such as dashboards or Terraform. The secret is shown once.',
    fields: [{ k: 'user', label: 'For user', type: 'select', options: userOpts() }, { k: 'tokenid', label: 'Token name', req: true, check: ident }, ...(p.privsep ? [] : [LIMIT]), until(p), { k: 'comment', label: 'Note', wide: true }],
    submit: async (v) => {
      const r = await write<any>('POST', tokenPath(v.user, v.tokenid), clean({ privsep: v.privsep || p.privsep ? 1 : 0, comment: v.comment, expire: tokenEnd(v.expire, p.max) || '' }));
      return { show: `${r['full-tokenid']}=${r.value}` };
    },
  });
}
export async function editToken(user: string, t: any) {
  const p = await policy(), own = truthy(t.privsep ?? 1), had = +t.expire || 0;
  openForm({
    title: `Edit ${user}!${t.tokenid}`, ok: 'Save',
    fields: [{ ...LIMIT, def: on(own) }, { ...until(p, had), req: false }, { k: 'comment', label: 'Note', wide: true, def: t.comment ?? '' }],
    submit: async (v) => { // only what changed: the rules apply to a changed end date, not to the one it has
      const end = tokenEnd(v.expire, p.max, had);
      const ch = { ...(!!v.privsep !== own ? { privsep: v.privsep ? 1 : 0 } : {}), ...(end !== had ? { expire: end } : {}), ...(v.comment !== (t.comment ?? '') ? { comment: v.comment } : {}) };
      if (Object.keys(ch).length) await write('PUT', tokenPath(user, t.tokenid), ch);
    },
  });
}
export async function newSecret(user: string, t: any) {
  const p = await policy(), had = +t.expire || 0;
  openForm({
    title: `New secret for ${user}!${t.tokenid}?`, ok: 'Make a new secret', danger: () => true,
    intro: 'The old secret stops working at once, so every app that uses it needs the new one. Its permissions stay. The secret is shown once.',
    fields: had ? [{ ...until(p, had), req: false }] : [],
    submit: async (v) => {
      const end = had ? tokenEnd(v.expire, p.max, had) : had;
      const r = await write<any>('PUT', tokenPath(user, t.tokenid), { regenerate: 1, ...(end !== had ? { expire: end } : {}) });
      return { show: `${r['full-tokenid'] ?? `${user}!${t.tokenid}`}=${r.value}` };
    },
  });
}

// ---- permissions ------------------------------------------------------------------

type Acl = { path: string; type: string; ugid: string; roleid: string; propagate?: number | boolean };
const KIND: Record<string, string> = { group: 'groups', token: 'tokens', user: 'users' };
const DOWN: Field = { k: 'propagate', label: 'Also on everything inside it', type: 'check', def: '1' };
export const addPermission = () => openForm({
  title: 'Give a permission', ok: 'Give',
  fields: [
    { k: 'who', label: 'Who', type: 'select', options: once(async () => {
      const [u, g] = await Promise.all([opt<any[]>('/access/users?full=1'), opt<any[]>('/access/groups')]);
      return [...(u ?? []).map((x): Opt => ['user:' + x.userid, x.userid]), ...(g ?? []).map((x): Opt => ['group:' + x.groupid, 'group ' + x.groupid]),
        ...(u ?? []).flatMap((x) => (x.tokens ?? []).map((t: any): Opt => [`token:${x.userid}!${t.tokenid}`, `API token ${x.userid}!${t.tokenid}`]))];
    }) },
    { k: 'role', label: 'Can do', type: 'select', options: once(roleOpts) },
    { k: 'path', label: 'On', type: 'select', wide: true, options: once(async () => [...(await placeOpts()), ['own', 'another path…'] as Opt]) },
    { k: 'own', label: 'Path', req: true, show: (v) => v.path === 'own', placeholder: '/mapping/usb/dongle', check: (x) => (/^\/[^\s]*$/.test(x) ? undefined : 'Starts with /.') },
    DOWN,
  ],
  submit: async (v) => {
    const i = v.who.indexOf(':');
    await write('PUT', '/access/acl', { path: v.path === 'own' ? v.own : v.path, roles: v.role, [KIND[v.who.slice(0, i)]]: v.who.slice(i + 1), propagate: v.propagate ? 1 : 0 });
  },
});
export const editAcl = (a: Acl) => openForm({
  title: `Change ${a.ugid}'s role on ${a.path}`, ok: 'Save',
  fields: [{ k: 'role', label: 'Can do', type: 'select', def: a.roleid, options: once(roleOpts) }, { ...DOWN, def: on(truthy(a.propagate ?? 1)) }],
  submit: async (v) => {
    const who = { [KIND[a.type] ?? 'users']: a.ugid };
    // the new role first, so there is no moment without one
    await write('PUT', '/access/acl', { path: a.path, roles: v.role, ...who, propagate: v.propagate ? 1 : 0 });
    if (v.role !== a.roleid) await write('PUT', '/access/acl', { path: a.path, roles: a.roleid, ...who, delete: 1 });
  },
});

// ---- pools ------------------------------------------------------------------------

const guestPick = (taken: Record<string, string>, own?: string): Opt[] => allGuests().map((g) => { const p = taken[String(g.vmid)]; return [String(g.vmid), `${g.name} (${g.vmid})${p && p !== own ? `, now in ${p}` : ''}`]; });
const inPools = () => Object.fromEntries(allGuests().filter((g) => (g as any).pool).map((g) => [String(g.vmid), String((g as any).pool)]));
const storPick = (saved: string[]) => once(async () => withSaved(((await opt<any[]>('/storage')) ?? []).map((s): Opt => [s.storage, s.storage]), saved));
const members = (own?: string, vms = '', stor = ''): Field[] => [
  { k: 'vms', label: 'Guests', type: 'multi', cell: guestCell, def: vms, options: withSaved(guestPick(inPools(), own), list(vms)), help: 'A guest can be in one pool only; ticking it here moves it' },
  { k: 'storage', label: 'Storage', type: 'multi', def: stor, options: storPick(list(stor)) },
];
/** The pool goes along as a value, since a pool inside another has a slash in its name. */
const put = (poolid: string, p: Record<string, string | number>) => write('PUT', '/pools', { poolid, ...p });
export const memberChange = (before: string[], after: string[]) => ({ add: after.filter((x) => !before.includes(x)), drop: before.filter((x) => !after.includes(x)) });

export const addPool = (parent = '') => openForm({
  title: parent ? `Add a pool in ${parent}` : 'Add a pool',
  intro: 'A group of guests and storage, so you can give someone access to just those.',
  fields: [
    { k: 'poolid', label: 'Name', req: true, check: ident },
    { k: 'parent', label: 'Inside', type: 'select', def: parent, options: once(async () => [['', 'no other pool'] as Opt, ...((await opt<any[]>('/pools')) ?? []).filter((p) => p.poolid.split('/').length < 3).map((p): Opt => [p.poolid, p.poolid])]) },
    { k: 'comment', label: 'Note', wide: true }, ...members(),
  ],
  submit: async (v) => {
    const poolid = (v.parent ? v.parent + '/' : '') + v.poolid;
    await write('POST', '/pools', clean({ poolid, comment: v.comment }));
    if (v.vms || v.storage) await put(poolid, clean({ vms: v.vms, storage: v.storage, 'allow-move': v.vms ? 1 : '' }));
  },
});
export const editPool = (p: any) => {
  const vms: string[] = p.members.filter((m: any) => m.vmid).map((m: any) => String(m.vmid)), stor: string[] = p.members.filter((m: any) => m.type === 'storage').map((m: any) => String(m.storage));
  openForm({
    title: `Edit pool ${p.poolid}`, ok: 'Save',
    fields: [{ k: 'comment', label: 'Note', def: p.comment ?? '', wide: true }, ...members(p.poolid, vms.join(','), [...new Set(stor)].join(','))],
    submit: async (v) => {
      const g = memberChange(vms, list(v.vms)), s = memberChange([...new Set(stor)], list(v.storage));
      if (v.comment !== (p.comment ?? '')) await put(p.poolid, { comment: v.comment });
      if (g.drop.length || s.drop.length) await put(p.poolid, clean({ vms: g.drop.join(','), storage: s.drop.join(','), delete: 1 }));
      if (g.add.length || s.add.length) await put(p.poolid, clean({ vms: g.add.join(','), storage: s.add.join(','), 'allow-move': g.add.length ? 1 : '' }));
    },
  });
};
