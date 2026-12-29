import { describe, expect, it } from 'vitest';
import { anywhere, explain, has, ownRights, placeName, placesWith, plain, why, type Perms, type Rights } from './rights';

const as = (perms: Perms | null, known: string[] = []): Rights => ({ root: false, perms, known: new Set(known) });

describe('has', () => {
  it('goes by the path itself when it is listed', () => {
    const r = as({ '/': { 'VM.Audit': 1 }, '/vms/100': { 'VM.Console': 0 } });
    expect(has(r, 'VM.Console', '/vms/100')).toBe(true);
    expect(has(r, 'VM.Audit', '/vms/100')).toBe(false); // a permission on the path replaces the inherited ones
  });
  it('takes what propagates from the nearest listed path above', () => {
    const r = as({ '/': { 'Sys.Audit': 1 }, '/vms': { 'VM.Audit': 1, 'VM.Clone': 0 } });
    expect(has(r, 'VM.Audit', '/vms/100')).toBe(true);
    expect(has(r, 'VM.Clone', '/vms/100')).toBe(false); // only on /vms itself
    expect(has(r, 'VM.Clone', '/vms')).toBe(true);
    expect(has(r, 'Sys.Audit', '/nodes/pve1')).toBe(true);
    expect(has(r, 'Sys.Audit', '/vms/100')).toBe(false);
  });
  it('accepts any of several privileges', () => {
    const r = as({ '/storage/nas': { 'Datastore.AllocateSpace': 1 } });
    expect(has(r, 'Datastore.Audit|Datastore.AllocateSpace', '/storage/nas')).toBe(true);
    expect(has(r, 'Datastore.Audit', '/storage/nas')).toBe(false);
  });
  it('has nothing without any permission, and allows what it cannot know', () => {
    expect(has(as({}), 'VM.Audit', '/vms/100')).toBe(false);
    expect(has(as(null), 'VM.Audit', '/vms/100')).toBe(true);
    expect(has({ ...as({}), root: true }, 'VM.Audit', '/')).toBe(true);
    expect(has(as({}, ['VM.Audit']), 'VM.Replicate', '/vms/100')).toBe(true); // this Proxmox has no such privilege
    expect(has(as({}, ['VM.Audit', 'VM.Replicate']), 'VM.Replicate', '/vms/100')).toBe(false);
  });
});

describe('places', () => {
  const r = as({ '/pool/lab': { 'VM.Allocate': 1, 'Pool.Audit': 1 }, '/pool/lab/sub': { 'VM.Allocate': 1 }, '/pool/look': { 'Pool.Audit': 1 }, '/vms/100': { 'VM.Clone': 0 } });
  it('lists the pools where new guests may go', () => expect(placesWith(r, 'VM.Allocate', '/pool/')).toEqual(['lab', 'lab/sub']));
  it('knows whether there is any place at all', () => {
    expect(anywhere(r, 'VM.Clone')).toBe(true);
    expect(anywhere(r, 'VM.Migrate')).toBe(false);
  });
});

describe('ownRights', () => {
  const roles = [{ roleid: 'PVEAuditor', privs: 'Sys.Audit,VM.Audit' }, { roleid: 'PVEVMUser', privs: 'VM.Audit,VM.Console' }];
  it('names roles and leaves out what is only inherited', () => {
    const p = { 'Sys.Audit': 1, 'VM.Audit': 1 };
    expect(ownRights({ '/': p, '/vms': p, '/nodes': p }, roles)).toEqual([['PVEAuditor', '/']]);
  });
  it('shows a pool once, not every guest in it', () => {
    expect(ownRights({ '/pool/lab': { 'VM.Audit': 1, 'VM.Console': 1 }, '/vms/100': { 'VM.Audit': 0, 'VM.Console': 0 } }, roles)).toEqual([['PVEVMUser', '/pool/lab']]);
  });
  it('has no name for a mix of rights', () => expect(ownRights({ '/vms/100': { 'VM.Audit': 1 } }, roles)).toEqual([[null, '/vms/100']]));
});

describe('words', () => {
  it('names places', () => {
    expect(placeName('/')).toBe('the whole cluster');
    expect(placeName('/vms/100')).toBe('guest 100');
    expect(placeName('/sdn/zones/lan/web')).toBe('network web');
  });
  it('gives the reason only when something is missing', () => {
    expect(why(as({}), 'Sys.Modify', '/nodes/pve1')).toBe('You need Sys.Modify on node pve1.');
    expect(why(as({ '/': { 'Sys.Modify': 1 } }), 'Sys.Modify', '/nodes/pve1')).toBe('');
  });
  it('explains a refusal and keeps what Proxmox said', () => {
    const m = '403 Permission check failed (/vms/100, VM.PowerMgmt)';
    expect(explain(m)?.text).toBe('You need VM.PowerMgmt on guest 100.');
    expect(explain(m)?.raw).toBe('Permission check failed (/vms/100, VM.PowerMgmt)');
    expect(explain('403 Permission check failed (/, Sys.Modify)')?.text).toBe('You need Sys.Modify on the whole cluster.');
    expect(explain('storage nas is not online')).toBeNull();
  });
  it('leaves other errors as they are', () => expect(plain(new Error('storage nas is not online'))).toBe('storage nas is not online'));
});
