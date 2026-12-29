import { describe, it, expect } from 'vitest';
import { pendingChanges, dropWaiting } from './pending';

describe('changes waiting for a restart', () => {
  it('ignores settings already in use', () => expect(pendingChanges([{ key: 'cores', value: 2 }, { key: 'memory', value: 512, pending: '512' }, { key: 'digest', value: 'x' }])).toEqual([]));
  it('handles a failed read', () => expect(pendingChanges(null)).toEqual([]));
  it('shows old and new', () => expect(pendingChanges([{ key: 'cores', value: 2, pending: 4 }])).toEqual([{ key: 'cores', label: 'CPU cores', now: '2', next: '4' }]));
  it('shows only the parts of a device that differ', () => {
    expect(pendingChanges([{ key: 'scsi0', value: 'a:b,size=8G', pending: 'a:b,cache=writeback,size=8G' }])).toEqual([{ key: 'scsi0', label: 'Disk scsi0', now: 'not set', next: 'cache=writeback' }]);
  });
  it('shows added and removed devices', () => {
    expect(pendingChanges([{ key: 'net1', pending: 'virtio=x,bridge=vmbr0' }, { key: 'mp0', value: 'a:b,mp=/x', delete: 1 }])).toEqual([
      { key: 'mp0', label: 'Mount 0', now: 'a:b,mp=/x', next: 'removed' }, { key: 'net1', label: 'Network card net1', now: 'not there', next: 'virtio=x,bridge=vmbr0' }]);
  });
  it('says a removed setting goes back to its default', () => expect(pendingChanges([{ key: 'balloon', value: 0, delete: 1 }])[0]).toMatchObject({ now: '0', next: 'back to the default' }));
});

describe('emptying a setting', () => {
  const list = [{ key: 'nameserver', pending: '1.1.1.1' }, { key: 'searchdomain', value: 'lan', pending: 'home' }];
  it('reverts one that was only waiting', () => expect(dropWaiting({ delete: 'nameserver', digest: 'x' }, list)).toEqual({ digest: 'x', revert: 'nameserver' }));
  it('still deletes one in use', () => expect(dropWaiting({ delete: 'nameserver,searchdomain' }, list)).toEqual({ delete: 'searchdomain', revert: 'nameserver' }));
  it('leaves other saves alone', () => {
    expect(dropWaiting({ cores: 2 }, list)).toEqual({ cores: 2 });
    expect(dropWaiting({ delete: 'searchdomain' }, null)).toEqual({ delete: 'searchdomain' });
  });
});
