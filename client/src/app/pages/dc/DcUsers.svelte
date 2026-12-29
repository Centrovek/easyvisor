<script lang="ts">
  // Who can do what: users with their roles, where they apply, two-factor and
  // API tokens; then groups, sign-in realms and roles.
  import { Page, ListTile, type Cell } from '../../tiles';
  import { ownRights, placeName } from '../../../lib/rights';
  import { need, needSome, rights as mine, unread } from '../../../lib/rights.svelte';
  import { addUser, addGroup, addToken, addPermission, editUser, editGroup, editToken, editAcl, newSecret } from '../../../lib/userforms';
  import { kept, write } from '../../../lib/api';
  import { setPassword, delUser, delGroup, delToken, delAcl } from '../../../lib/editors';
  import { ask } from '../../../lib/confirm.svelte';
  import { live } from '../../../lib/guest.svelte';
  import { openRole, openTfa } from '../../../lib/access.svelte';
  import { REALM_NAME, TFA_NAME, canSync, privsOf, realmOf, roleDialog, type Role } from '../../../lib/access';
  import { addRealm, delRealm, editRealm, me, syncJobForm, syncRealm, type SyncJob } from '../../../lib/accessforms';
  import { act, remove } from '../../../lib/editors';

  let users = $state<any[] | null>(null);
  let acl = $state<any[]>([]);
  let groups = $state<any[]>([]);
  let realms = $state<any[]>([]);
  let tfa = $state<any[]>([]);
  let roles = $state<Role[]>([]);
  let jobs = $state<SyncJob[]>([]);

  const ROLE: Record<string, string> = { Administrator: 'Everything', PVEAdmin: 'Almost everything', PVEAuditor: 'Read only', PVEVMUser: 'Use and back up guests', PVEVMAdmin: 'Manage guests', PVEDatastoreUser: 'Use storage', PVEPoolUser: 'Use pool', NoAccess: 'Nothing' };
  const where = (p: string) => (p === '/' ? 'whole cluster' : p === '/vms' ? 'all guests' : p === '/storage' ? 'all storage' : p === '/nodes' ? 'all nodes' : p.replace(/^\/pool\//, 'pool ').replace(/^\/vms\//, 'guest ').replace(/^\/storage\//, 'storage ').replace(/^\/nodes\//, 'node '));
  const rights = (u: any) => acl.filter((a) => a.ugid === u.userid || (a.type === 'group' && String(u.groups ?? '').split(',').includes(a.ugid)));
  const tfaOf = (u: string) => (tfa.find((t) => t.userid === u)?.entries ?? []).filter((e: any) => e.enable !== 0).map((e: any) => e.type);
  const isRoot = (u: any) => u.userid === 'root@pam';

  const ends = (t: number) => (t * 1000 < Date.now() ? 'expired ' : 'expires ') + new Date(t * 1000).toLocaleDateString();

  async function load() {
    const [u, a, g, r, t, ro, j] = await Promise.all([kept<any[]>('/access/users?full=1'), kept<any[]>('/access/acl'), kept<any[]>('/access/groups'), kept<any[]>('/access/domains'), kept<any[]>('/access/tfa'), kept<Role[]>('/access/roles'), kept<SyncJob[]>('/cluster/jobs/realm-sync')]);
    users = u ?? []; acl = a ?? []; groups = g ?? []; realms = r ?? []; tfa = t ?? [];
    roles = (ro ?? []).sort((x, y) => Number(x.special ?? 0) - Number(y.special ?? 0) || x.roleid.localeCompare(y.roleid)); jobs = j ?? [];
  }
  const usedBy = (id: string) => new Set(acl.filter((a) => a.roleid === id).map((a) => a.ugid)).size;
  const delRole = async (r: Role) => {
    if (await ask(roleDialog(me(), users ?? [], acl, roles, r.roleid, null))) await act('Delete the role', () => write('DELETE', `/access/roles/${encodeURIComponent(r.roleid)}`), false);
  };
  const delJob = (j: SyncJob) => remove({ what: 'sync schedule of', name: j.realm, path: `/cluster/jobs/realm-sync/${encodeURIComponent(j.id)}`, body: 'Users already copied stay.' });
  $effect(() => live(load));
  const noUsers = $derived(need('User.Modify', '/access/groups'));
  const noGroups = $derived(need('Group.Allocate', '/access/groups'));
  const noRoles = $derived(need('Sys.Modify', '/access'));
  /** Changing a user of a realm; creating, deleting and passwords also need a right on the realm. */
  const noUser = (u: string) => noUsers || need('Realm.AllocateUser', `/access/realm/${u.slice(u.lastIndexOf('@') + 1)}`);
  const noSelf = (u: string) => (u === mine.user ? '' : noUsers);
  const noAcl = (p: string) => need('Permissions.Modify', p);
  /** Who may change the permissions of everything also sees all of them; anyone else's list is partial. */
  const partAcl = $derived(!!noAcl('/'));
  const own = $derived(mine.perms ? ownRights(mine.perms, roles) : []);
  /** The signed-in user knows their own rights even when they may not read the permissions. */
  const isMe = (u: any) => u.userid === mine.user && !mine.root && !!mine.perms;
  const canDo = (u: any): Cell => (isMe(u) ? [...new Set(own.map(([role]) => (role ? ROLE[role] ?? role : 'Some things')))].join(', ') || 'Nothing yet'
    : isRoot(u) ? 'Everything' : rights(u).map((x) => ROLE[x.roleid] ?? x.roleid).join(', ') || (partAcl ? 'You may not see it' : unread('/access/acl') ? "couldn't be read" : 'Nothing yet'));
  const onWhat = (u: any): Cell => (isMe(u) ? { text: own.map(([, p]) => placeName(p)).join(', ') || '—', title: own.map(([role, p]) => `${placeName(p)}: ${role ?? Object.keys(mine.perms![p]).sort().join(', ')}`).join('\n') }
    : isRoot(u) ? 'whole cluster' : [...new Set(rights(u).map((x) => where(x.path)))].join(', ') || '—');
  const tokens = $derived(users && users.flatMap((u) => (u.tokens ?? []).map((t: any) => ({ u: u.userid as string, t }))));
  /** Each realm, with its sync schedules under it. */
  const realmRows = $derived(realms.flatMap((r): { id: string; r: any; job?: SyncJob }[] => [{ id: r.realm, r }, ...jobs.filter((j) => j.realm === r.realm).map((job) => ({ id: `${r.realm} ${job.id}`, r, job }))]));
</script>

<Page title="Users & permissions" sub="Who can do what, in one place: users, their groups, API tokens and two-factor."
  buttons={[{ label: 'Give a permission', run: () => addPermission(), no: needSome('Permissions.Modify') }, { label: '+ API token', run: () => addToken() }, { label: '+ Group', run: () => addGroup(), no: noGroups }, { label: '+ User', run: () => addUser(), no: noUsers, look: 'main' }]}>
  <ListTile title="Users" what="the users" path="/access/users" rows={users} key={(u) => u.userid} cols={[
    { label: 'User', get: (u) => [{ text: u.userid.slice(0, u.userid.lastIndexOf('@')), strong: true }, u.enable === 0 && { chip: 'disabled' }, !!+u.expire && { chip: ends(+u.expire) }] },
    { label: 'Can do', get: (u) => canDo(u), search: true },
    { label: 'On', get: (u) => onWhat(u) },
    { label: '2FA', get: (u) => !tfaOf(u.userid).length && unread('/access/tfa') ? { dot: 'o', text: "couldn't be read" } : ({ dot: tfaOf(u.userid).length ? '' : 'w', text: [...new Set(tfaOf(u.userid))].map((x: any) => TFA_NAME[x] ?? x).join(', ') || 'none' }) },
    { label: 'Tokens', get: (u) => [(u.tokens ?? []).length || '—', (u.tokens ?? []).some((t: any) => !t.expire) && '· no expiry'] },
    { label: 'Realm', get: (u) => realmOf(u.userid), adv: true, search: true },
  ]} filters={[['Without two-factor', (u) => !tfaOf(u.userid).length], ['Disabled', (u) => u.enable === 0]]}
    acts={(u) => ({ no: noUsers, noDel: noUser(u.userid), label: u.userid, edit: isRoot(u) ? undefined : () => editUser(u), del: isRoot(u) ? undefined : () => delUser(u.userid),
      extra: [['🛡', 'Two-factor', () => openTfa(u.userid), noSelf(u.userid)], ['🔑', 'Set password', () => setPassword(u.userid), u.userid === mine.user ? '' : noUser(u.userid)]] })} />
  <ListTile title="Groups" what="the groups" path="/access/groups" rows={users && groups} key={(g) => g.groupid} pick={false} cols={[
    { label: 'Group', get: (g) => [g.groupid, g.comment && { small: g.comment }] },
    { label: 'Members', get: (g) => String(g.users ?? '').split(',').filter(Boolean).map((x) => x.slice(0, x.lastIndexOf('@'))).join(', ') || 'empty', search: true },
  ]} acts={(g) => ({ no: noGroups, edit: () => editGroup(g), del: () => delGroup(g.groupid) })}
    empty={{ title: `No groups${need('User.Modify|Sys.Audit|Group.Allocate', '/access/groups') ? ' that you can see' : ''}` }} />
  <ListTile title="Permissions" rows={users && acl} key={(a) => `${a.type} ${a.ugid} ${a.roleid} ${a.path}`} pick={false} cols={[
    { label: 'Who', get: (a) => a.ugid + (a.type === 'group' ? ' (group)' : a.type === 'token' ? ' (token)' : '') },
    { label: 'Can do', get: (a) => ROLE[a.roleid] ?? a.roleid, search: true },
    { label: 'On', get: (a) => where(a.path) + (+(a.propagate ?? 1) ? '' : ' only'), search: true },
  ]} acts={(a) => ({ no: noAcl(a.path), label: a.ugid, edit: () => editAcl(a), del: () => delAcl(a) })}
    what="the permissions" path="/access/acl" empty={partAcl ? { title: 'You may not see who has which permissions', text: 'Your own are in the list above.' } : { title: 'No permissions', text: 'Only root can do anything.' }} />
  <ListTile title="API tokens" what="the users" path="/access/users" rows={tokens} key={(x) => x.u + x.t.tokenid} pick={false} cols={[
    { label: 'Token', get: (x) => `${x.u}!${x.t.tokenid}` },
    { label: 'Rights', get: (x) => (+(x.t.privsep ?? 1) ? 'its own' : 'all rights of the user') },
    { label: 'Ends', get: (x) => (+x.t.expire ? ends(+x.t.expire) : 'no expiry'), sort: (x) => +x.t.expire || Infinity },
  ]} acts={(x) => ({ no: noSelf(x.u), label: x.t.tokenid, extra: [['↻', 'New secret', () => newSecret(x.u, x.t)]], edit: () => editToken(x.u, x.t), del: () => delToken(x.u, x.t.tokenid) })}
    empty={{ title: `No API tokens${noUsers && need('Sys.Audit', '/access/groups') ? ' that you can see' : ''}` }} />
  <ListTile title="Sign-in realms" what="the sign-in realms" path="/access/domains" rows={users && realmRows} key={(r) => r.id} sort="given" pick={false} indent={(r) => (r.job ? 1 : 0)} buttons={[{ label: '+ Realm', run: () => addRealm(), no: need('Realm.Allocate', '/access/realm') }]} cols={[
    { label: 'Realm', get: (r) => (r.job ? [`syncs ${r.job.schedule}`, r.job.enabled !== undefined && !Number(r.job.enabled) && { chip: 'off' }] : [r.r.realm, r.r.default && { chip: 'default' }, r.r.tfa && { chip: '2FA required' }]) },
    { label: 'Users from', get: (r) => (r.job ? r.job.comment ?? '' : r.r.type === 'pam' ? 'Linux users, must exist on each node' : r.r.type === 'pve' ? 'cluster-wide users' : REALM_NAME[r.r.type] ?? r.r.type) },
  ]} acts={(x) => { const r = x.r, sync = need('Realm.AllocateUser', `/access/realm/${r.realm}`) || noUsers; return x.job
      ? { no: sync, noDel: need('Sys.Modify', '/'), label: `sync schedule of ${r.realm}`, edit: () => syncJobForm(r.realm, x.job), del: () => delJob(x.job!) }
      : { no: need('Realm.Allocate', '/access/realm'), label: r.realm, extra: canSync(r.type) ? [['⟳', 'Sync now', () => syncRealm(r), sync], ['🕑', 'Sync on a schedule', () => syncJobForm(r.realm), sync]] : [], edit: () => editRealm(r), del: r.type === 'pam' || r.type === 'pve' ? undefined : () => delRealm(r) }; }} />
  <ListTile title="Roles" what="the roles" path="/access/roles" rows={users && roles} key={(r) => r.roleid} sort="given" pick={false} buttons={[{ label: '+ Role', run: () => openRole(), no: noRoles }]} cols={[
    { label: 'Role', get: (r) => ({ text: r.roleid, title: privsOf(r).join(', '), chip: r.special ? undefined : 'custom' }) },
    { label: 'Used', get: (r) => (usedBy(r.roleid) ? `used by ${usedBy(r.roleid)}` : partAcl ? '' : 'unused') },
  ]} acts={(r) => ({ no: noRoles, label: r.roleid, extra: [['⧉', 'New role from this one', () => openRole(undefined, r)]], edit: r.special ? undefined : () => openRole(r), del: r.special ? undefined : () => delRole(r) })} />
</Page>
