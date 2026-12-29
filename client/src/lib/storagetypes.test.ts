import { describe, it, expect } from 'vitest';
import { ORDER, TYPES, changes, newProps, readKeep, storageName, uses, writeKeep } from './storagetypes';

describe('what a storage can be used for', () => {
  it('offers only what each kind can hold', () => {
    for (const t of ORDER) for (const [c] of uses(t)) if (c !== 'none') for (const x of c.split(',')) expect(TYPES[t].holds, `${t} ${c}`).toContain(x);
  });
  it('always offers something', () => { for (const t of ORDER.filter((x) => x !== 'pbs')) expect(uses(t).length, t).toBeGreaterThan(0); });
  it('puts SAN storages forward as a base for LVM', () => expect(uses('iscsi')[0][0]).toBe('none'));
  it('does not offer guest disks on CephFS', () => expect(uses('cephfs').map(([c]) => c)).toEqual(['backup', 'iso,vztmpl', 'backup,iso,vztmpl,snippets']));
});

describe('settings', () => {
  it('sends trimmed values and leaves out empty ones, but keeps a password as typed', () =>
    expect(newProps('cifs', { server: ' nas ', share: 'vm', username: '', password: ' x ' })).toEqual({ server: 'nas', share: 'vm', password: ' x ' }));
  it('sends a ticked box as 1', () => expect(newProps('zfspool', { sparse: '1', blocksize: '' })).toEqual({ sparse: 1 }));
  it('sends only what changed', () => {
    const c = { type: 'nfs', options: 'vers=4', preallocation: 'off' };
    expect(changes('nfs', c, { options: 'vers=4', preallocation: 'off', 'snapshot-as-volume-chain': '' })).toEqual({ set: {}, del: [] });
    expect(changes('nfs', c, { options: '', preallocation: 'full', 'snapshot-as-volume-chain': '1' })).toEqual({ set: { preallocation: 'full', 'snapshot-as-volume-chain': 1 }, del: ['options'] });
  });
  it('never changes what is fixed, and leaves an empty password alone', () =>
    expect(changes('cifs', { type: 'cifs', server: 'a', username: 'me' }, { server: 'b', username: 'me', password: '' })).toEqual({ set: {}, del: [] }));
  it('turns a box off with 0', () => expect(changes('rbd', { krbd: 1 }, { krbd: '' })).toEqual({ set: { krbd: 0 }, del: [] }));
  it('reads is_mountpoint in both spellings', () => {
    expect(changes('dir', { is_mountpoint: 'yes' }, { is_mountpoint: '1' }).set).toEqual({});
    expect(changes('dir', { is_mountpoint: '0' }, { is_mountpoint: '' }).set).toEqual({});
  });
});

it('reads and writes how many backups to keep', () => {
  expect(readKeep('keep-last=3,keep-weekly=2')).toMatchObject({ 'keep-last': '3', 'keep-weekly': '2', 'keep-daily': '' });
  expect(writeKeep(readKeep('keep-weekly=2,keep-last=3'))).toBe('keep-last=3,keep-weekly=2');
  expect(writeKeep(readKeep('keep-all=1'))).toBe('');
  expect(writeKeep(readKeep(undefined))).toBe('');
});
it('checks names the way Proxmox does', () => {
  for (const ok of ['tank', 'nas-1', 'a1', 'My.Store']) expect(storageName(ok)).toBeUndefined();
  for (const no of ['a', '1a', 'nas-', 'my store']) expect(storageName(no)).toBeTruthy();
});
