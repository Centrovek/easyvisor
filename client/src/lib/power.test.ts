import { describe, it, expect } from 'vitest';
import { powerState, powerOps, powerCall, canRun, nodeDialog, type NodeFacts } from './power';

describe('guest power', () => {
  it('tells paused and hibernated from off', () => {
    expect(powerState({ status: 'running' })).toBe('on');
    expect(powerState({ status: 'paused' })).toBe('paused');
    expect(powerState({ status: 'stopped', lock: 'suspended' })).toBe('hibernated');
    expect(powerState({ status: 'stopped' })).toBe('off');
    expect(powerState({ status: 'prelaunch', lock: 'backup' })).toBe('off');
    expect(powerState({ status: 'io-error' })).toBe('on');
  });
  it('offers what Proxmox allows in each state', () => {
    expect(powerOps('vm', 'on').more).toEqual(['pause', 'hibernate', 'reset', 'stop']);
    expect(powerOps('ct', 'on').more).toEqual(['stop']);
    expect(powerOps('vm', 'paused')).toEqual({ main: ['resume'], more: ['reset', 'stop'] });
    expect(powerOps('vm', 'off')).toEqual({ main: ['start'], more: [] });
  });
  it('only lets force stop interrupt, and only a shutdown', () => {
    expect(canRun('reboot', [])).toBe(true);
    expect(canRun('stop', ['shutdown'])).toBe(true);
    expect(canRun('stop', ['shutdown', 'stop'])).toBe(false);
    expect(canRun('stop', ['reboot'])).toBe(false);
    expect(canRun('reset', ['shutdown'])).toBe(false);
  });
  it('maps actions to API calls', () => {
    expect(powerCall('pause', 'on')).toEqual({ path: 'suspend' });
    expect(powerCall('hibernate', 'on')).toMatchObject({ path: 'suspend', params: { todisk: 1 } });
    expect(powerCall('resume', 'paused').path).toBe('resume');
    expect(powerCall('resume', 'hibernated').path).toBe('start');
    expect(powerCall('stop', 'on')).toEqual({ path: 'stop' });
    expect(powerCall('stop', 'on', true).params).toEqual({ 'overrule-shutdown': 1 });
  });
});

describe('nodeDialog', () => {
  const f: NodeFacts = { guests: [], haGuests: [], policy: 'conditional', osds: [], nodesOnline: 3, nodesTotal: 3, local: false };
  const text = (op: 'reboot' | 'shutdown', x: Partial<NodeFacts>) => (nodeDialog(op, 'n1', { ...f, ...x }).facts ?? []).map((y) => y.t).join('\n');
  it('always wants the node name typed', () => {
    expect(nodeDialog('shutdown', 'n1', f)).toMatchObject({ level: 'typed', name: 'n1', danger: true, ok: 'Shut down node' });
    expect(nodeDialog('reboot', 'n1', f)).toMatchObject({ level: 'typed', name: 'n1', ok: 'Restart node' });
  });
  it('says what HA does under each policy', () => {
    const ha = { haGuests: ['web'] };
    expect(text('shutdown', ha)).toMatch(/starts it on other nodes/);
    expect(text('reboot', ha)).toMatch(/stay off until n1 is back/);
    expect(text('shutdown', { ...ha, policy: 'freeze' })).toMatch(/stay off until n1 is back/);
    expect(text('reboot', { ...ha, policy: 'migrate' })).toMatch(/to other nodes first/);
    expect(text('reboot', { ...ha, policy: 'failover' })).toMatch(/isn't back soon/);
  });
  it('warns when the rest of the cluster is no majority', () => {
    expect(text('shutdown', {})).not.toMatch(/quorum/);
    expect(text('shutdown', { nodesOnline: 2 })).toMatch(/Only 1 of 3/);
    expect(text('shutdown', { nodesOnline: 2, nodesTotal: 2 })).toMatch(/Only 1 of 2/);
    expect(text('shutdown', { nodesOnline: 1, nodesTotal: 1 })).not.toMatch(/quorum/);
  });
  it('warns when this page is served by that node', () => expect(text('shutdown', { local: true })).toMatch(/connected through n1/));
});
