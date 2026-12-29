import { describe, it, expect } from 'vitest';
import { guestDialog, cancelsShutdown, type GuestFacts } from './confirm.svelte';

const f: GuestFacts = { running: true, critical: false, protection: false, ha: false, snapshots: 0, lastBackup: null, busy: [] };
const NOW = 1_800_000_000;

describe('guestDialog: how hard to ask', () => {
  it('starts without asking', () => expect(guestDialog('start', 'VM', 'web', f).level).toBe('none'));
  it('asks once to shut down or restart', () => {
    expect(guestDialog('shutdown', 'VM', 'web', f)).toMatchObject({ level: 'quick', ok: 'Shut down' });
    expect(guestDialog('reboot', 'container', 'web', f)).toMatchObject({ level: 'quick', ok: 'Restart' });
  });
  it('wants the name typed for critical guests', () => {
    expect(guestDialog('shutdown', 'VM', 'db', { ...f, critical: true })).toMatchObject({ level: 'typed', name: 'db' });
  });
  it('asks once to force stop, reset, pause or hibernate, and never to resume', () => {
    expect(guestDialog('stop', 'container', 'web', f)).toMatchObject({ level: 'quick', ok: 'Force stop', danger: true });
    expect(guestDialog('reset', 'VM', 'web', f)).toMatchObject({ level: 'quick', ok: 'Reset', danger: true });
    expect(guestDialog('pause', 'VM', 'web', f)).toMatchObject({ level: 'quick', ok: 'Pause' });
    expect(guestDialog('hibernate', 'VM', 'web', { ...f, critical: true })).toMatchObject({ level: 'typed', ok: 'Hibernate' });
    expect(guestDialog('resume', 'VM', 'web', f).level).toBe('none');
  });
  it('blocks hibernating what Proxmox would refuse', () => {
    expect(guestDialog('hibernate', 'VM', 'web', { ...f, ha: true }).level).toBe('block');
    expect(guestDialog('hibernate', 'VM', 'web', { ...f, pci: true }).level).toBe('block');
  });
  it('says a force stop cancels a running shutdown, except under HA', () => {
    const busy = { ...f, busy: ['qmshutdown'] };
    expect(guestDialog('stop', 'VM', 'web', busy).facts).toEqual([{ t: 'Cancels the shutdown that is still running' }]);
    expect(cancelsShutdown({ ...busy, ha: true })).toBe(false);
  });
  it('mentions HA keeping a guest stopped', () => {
    expect(guestDialog('shutdown', 'VM', 'web', { ...f, ha: true }).facts?.some((x) => /HA manages it/.test(x.t))).toBe(true);
  });
  it('blocks destroying a running or protected guest', () => {
    expect(guestDialog('destroy', 'VM', 'web', f)).toMatchObject({ level: 'block' });
    expect(guestDialog('destroy', 'VM', 'web', { ...f, running: false, protection: true })).toMatchObject({ level: 'block' });
  });
  it('wants the name typed to destroy, and warns about old or missing backups and snapshots', () => {
    const d = guestDialog('destroy', 'container', 'old', { ...f, running: false, snapshots: 2, lastBackup: NOW - 10 * 86400 }, NOW);
    expect(d).toMatchObject({ level: 'typed', danger: true, name: 'old' });
    expect(d.facts).toEqual(expect.arrayContaining([{ k: 'w', t: 'Last backup 10 days ago' }, { k: 'w', t: '2 snapshots will be deleted with it' }]));
    expect(guestDialog('destroy', 'VM', 'x', { ...f, running: false }, NOW).facts).toContainEqual({ k: 'w', t: 'Never backed up' });
  });
  it('wants the name typed to unlock while a task is still running', () => {
    expect(guestDialog('unlock', 'container', 'c', { ...f, lock: 'backup' })).toMatchObject({ level: 'quick' });
    expect(guestDialog('unlock', 'container', 'c', { ...f, lock: 'backup', busy: ['vzdump'] })).toMatchObject({ level: 'typed' });
  });
});
