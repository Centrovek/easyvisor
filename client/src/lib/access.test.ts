import { describe, it, expect } from 'vitest';
import { deleteRealmDialog, dropTfaDialog, fromB64url, keyCreateOptions, keyGetOptions, lostPrivs, meetsRealm, privGroups, realmChanges, requireTfaDialog, roleCheck, roleDialog, rpIdProblem, syncParams, syncValues, tfaSetting, toB64url, totpSecret, totpUri, type TfaEntry } from './access';

const totp: TfaEntry = { id: 'a', type: 'totp', enable: 1 };
const key: TfaEntry = { id: 'k', type: 'webauthn' };
const rec: TfaEntry = { id: 'recovery', type: 'recovery', enable: 1 };

describe('second factors', () => {
  it('makes a 160-bit base32 secret, different each time', () => {
    expect(totpSecret()).toMatch(/^[A-Z2-7]{32}$/);
    expect(totpSecret()).not.toBe(totpSecret());
  });
  it('writes the address an authenticator app reads', () => {
    expect(totpUri('ann@pve', 'Proxmox VE pve1', 'ABC')).toBe('otpauth://totp/Proxmox%20VE%20pve1:ann%40pve?secret=ABC&period=30&digits=6&algorithm=SHA1&issuer=Proxmox%20VE%20pve1');
  });
  it('round-trips base64url without padding', () => {
    const b = new Uint8Array([251, 255, 0, 1]);
    expect(toB64url(b)).toBe('-_8AAQ');
    expect([...fromB64url('-_8AAQ')]).toEqual([...b]);
  });
  it('turns Proxmox’s key challenges into bytes and keeps the text', () => {
    const c = keyCreateOptions(JSON.stringify({ publicKey: { challenge: '-_8AAQ', user: { id: 'AAE' }, excludeCredentials: [{ id: 'AAE', type: 'public-key' }] } }));
    expect(c.text).toBe('-_8AAQ');
    expect([...(c.options.publicKey!.user.id as Uint8Array)]).toEqual([0, 1]);
    const w = { publicKey: { challenge: '-_8AAQ', allowCredentials: [{ id: 'AAE', type: 'public-key' }] } };
    keyGetOptions(w);
    expect(keyGetOptions(w).text).toBe('-_8AAQ'); // a second try still works
  });
  it('knows what a realm accepts', () => {
    expect(meetsRealm('', [])).toBe(true);
    expect(meetsRealm('oath', [rec])).toBe(false);
    expect(meetsRealm('oath', [{ ...totp, enable: 0 }])).toBe(false);
    expect(meetsRealm('oath', [key])).toBe(true);
    expect(meetsRealm('yubico', [totp])).toBe(false);
  });
  it('refuses to drop the last one a realm requires', () => {
    expect(dropTfaDialog('a@pve', 'a@pve', totp, [totp, rec], 'oath', 'remove').level).toBe('block');
    expect(dropTfaDialog('a@pve', 'a@pve', totp, [totp, key], 'oath', 'off').level).toBe('quick');
  });
  it('warns hard when only recovery keys would be left', () => {
    expect(dropTfaDialog('a@pve', 'a@pve', totp, [totp, rec], '', 'remove')).toMatchObject({ level: 'typed', name: 'a@pve' });
    expect(dropTfaDialog('a@pve', 'a@pve', totp, [totp], '', 'remove')).toMatchObject({ level: 'quick', facts: [{ k: 'w', t: 'You will sign in with only a password' }] });
  });
});

describe('roles', () => {
  const roles = [{ roleid: 'Administrator', special: 1, privs: 'Permissions.Modify,Sys.Audit,VM.Audit' }, { roleid: 'Ops', privs: 'Permissions.Modify,VM.Audit' }, { roleid: 'Look', privs: 'VM.Audit' }];
  const users = [{ userid: 'ann@pve', groups: 'admins' }, { userid: 'bob@pve' }];
  const viaGroup = [{ path: '/', type: 'group', ugid: 'admins', roleid: 'Ops' }];
  it('refuses to take away your own right to manage permissions, also through a group', () => {
    expect(roleDialog('ann@pve', users, viaGroup, roles, 'Ops', null).level).toBe('block');
    expect(roleDialog('ann@pve', users, viaGroup, roles, 'Ops', ['VM.Audit']).level).toBe('block');
    expect(roleDialog('bob@pve', users, viaGroup, roles, 'Ops', null)).toMatchObject({ level: 'typed', name: 'Ops' });
    expect(roleDialog('root@pam', users, viaGroup, roles, 'Ops', null).level).toBe('typed');
  });
  it('sees what another role on the same path still gives', () => {
    const both = [...viaGroup, { path: '/', type: 'user', ugid: 'ann@pve', roleid: 'Administrator' }];
    expect(lostPrivs('ann@pve', users, both, roles, 'Ops', null)).toEqual([]);
    expect(lostPrivs('ann@pve', users, [...viaGroup, { path: '/vms/100', type: 'user', ugid: 'ann@pve', roleid: 'Administrator' }], roles, 'Ops', null)).toEqual(['Permissions.Modify', 'VM.Audit']);
  });
  it('asks only when someone loses something', () => {
    expect(roleDialog('bob@pve', users, viaGroup, roles, 'Ops', ['Permissions.Modify', 'VM.Audit', 'Sys.Audit']).level).toBe('none');
    expect(roleDialog('bob@pve', users, [], roles, 'Look', null).level).toBe('quick');
    expect(roleDialog('root@pam', users, [], roles, 'Administrator', null).level).toBe('block');
  });
  it('checks names', () => {
    expect(roleCheck('Ops', ['Ops'])).toMatch(/already/);
    expect(roleCheck('PVEmine', [])).toMatch(/PVE/);
    expect(roleCheck('a b', [])).toBeTruthy();
    expect(roleCheck('Backup-Ops', [])).toBeUndefined();
  });
  it('shows every privilege once, also ones it does not know', () => {
    const l = ['VM.Audit', 'Sys.Audit', 'New.Thing', 'Permissions.Modify'];
    expect(privGroups(l).flatMap(([, x]) => x).sort()).toEqual([...l].sort());
  });
});

describe('realms', () => {
  const ldap = { server1: 'l1', base_dn: 'dc=x', user_attr: 'uid', mode: 'ldaps', verify: 1, bind_dn: 'cn=a', port: 636, sync_attributes: 'email=mail,comment=note', digest: 'd' };
  const same = { server1: 'l1', server2: '', base_dn: 'dc=x', user_attr: 'uid', mode: 'ldaps', verify: '1', port: '636', bind_dn: 'cn=a', password: '', sync_email: 'mail', sync_firstname: '', sync_lastname: '', tfa: '', comment: '', default: '' };
  it('sends nothing when nothing changed, and never touches a stored password unasked', () => {
    expect(realmChanges('ldap', same, ldap)).toEqual({ set: {}, del: [] });
    expect(realmChanges('ldap', { ...same, password: 'new' }, ldap)).toEqual({ set: { password: 'new' }, del: [] });
  });
  it('clears what was emptied, and the password with its account', () => {
    expect(realmChanges('ldap', { ...same, port: '', bind_dn: '' }, ldap)).toEqual({ set: {}, del: ['port', 'bind_dn', 'password'] });
  });
  it('keeps sync attributes the form does not show', () => {
    expect(realmChanges('ldap', { ...same, sync_lastname: 'sn' }, ldap).set).toEqual({ sync_attributes: 'email=mail,lastname=sn,comment=note' });
  });
  it('leaves settings alone that are not on the form', () => expect(realmChanges('pam', { comment: 'Linux', 'issuer-url': 'x' }).set).toEqual({ comment: 'Linux' }));
  it('sends only non-default settings for a new realm', () => {
    expect(realmChanges('openid', { 'issuer-url': 'https://i', 'client-id': 'c', 'client-key': 's', 'username-claim': '', autocreate: '', 'query-userinfo': '1' }).set).toEqual({ 'issuer-url': 'https://i', 'client-id': 'c', 'client-key': 's' });
  });
  it('replaces the old "secure" switch by the mode', () => {
    expect(realmChanges('ldap', { mode: 'ldaps' }, { secure: 1 })).toEqual({ set: {}, del: [] });
    expect(realmChanges('ldap', { mode: 'ldap+starttls' }, { secure: 1 })).toEqual({ set: { mode: 'ldap+starttls' }, del: ['secure'] });
  });
  it('writes the second-factor setting and keeps a stored Yubico key', () => {
    expect(tfaSetting({ tfa: 'oath', tfa_step: '30', tfa_digits: '8' })).toBe('type=oath,digits=8');
    expect(tfaSetting({ tfa: 'yubico', tfa_id: '1', tfa_key: '' }, 'type=yubico,id=1,key=abc=')).toBe('type=yubico,id=1,key=abc=');
    expect(realmChanges('pve', { tfa: '' }, { tfa: 'type=oath' })).toEqual({ set: {}, del: ['tfa'] });
    expect(realmChanges('pve', { tfa: 'oath', tfa_step: '30', tfa_digits: '6' }, { tfa: 'type=oath,step=30' })).toEqual({ set: {}, del: [] });
  });
  const users = [{ userid: 'ann@pve' }, { userid: 'bob@pve' }, { userid: 'off@pve', enable: 0 }, { userid: 'root@pam' }];
  it('refuses to require a second factor you do not have', () => {
    expect(requireTfaDialog('pve', 'oath', 'ann@pve', users, []).level).toBe('block');
    expect(requireTfaDialog('pam', 'oath', 'root@pam', users, []).level).toBe('block');
    expect(requireTfaDialog('pve', 'oath', 'root@pam', users, null).level).toBe('block');
  });
  it('names who else could not sign in', () => {
    const d = requireTfaDialog('pve', 'oath', 'ann@pve', users, [{ userid: 'ann@pve', entries: [totp] }]);
    expect(d).toMatchObject({ level: 'typed', name: 'pve' });
    expect(d.facts?.[0].t).toMatch(/: bob@pve$/);
  });
  it('refuses to delete built-in realms and your own', () => {
    expect(deleteRealmDialog({ realm: 'pam', type: 'pam' }, 'ann@pve', users).level).toBe('block');
    expect(deleteRealmDialog({ realm: 'corp', type: 'ldap' }, 'eve@corp', users).level).toBe('block');
    expect(deleteRealmDialog({ realm: 'corp', type: 'ldap' }, 'root@pam', users).level).toBe('typed');
  });
  it('round-trips sync options', () => {
    expect(syncParams({ scope: 'users', enable_new: '', rv_acl: '1', rv_entry: '1' })).toEqual({ scope: 'users', 'enable-new': 0, 'remove-vanished': 'entry;acl' });
    expect(syncValues('scope=users,enable-new=0,remove-vanished=acl;entry')).toEqual({ scope: 'users', enable_new: '', rv_entry: '1', rv_acl: '1', rv_properties: '' });
    expect(syncParams(syncValues(undefined))).toEqual({ scope: 'both', 'enable-new': 1, 'remove-vanished': 'none' });
  });
  it('checks the domain security keys are tied to', () => {
    expect(rpIdProblem('example.com', 'pve1.example.com')).toBeUndefined();
    expect(rpIdProblem('ample.com', 'pve1.example.com')).toBeTruthy();
    expect(rpIdProblem('192.0.2.1', '192.0.2.1')).toMatch(/IP/);
  });
});
