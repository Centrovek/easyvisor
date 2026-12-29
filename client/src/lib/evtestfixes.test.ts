import { beforeEach, describe, expect, it, vi } from 'vitest';

const asked: string[] = [];
let answer: unknown = null;
vi.mock('./api', async (real) => ({ ...(await real<typeof import('./api')>()), opt: async (p: string) => { asked.push(p); return answer; } }));
vi.mock('../app/router.svelte', () => ({ go: () => {} })); // the router needs a page

import { agentAddresses } from './agentip';
import { backupOutcomes, readRun } from './backupruns';
import { decimal, taskName } from './format';

beforeEach(() => { asked.length = 0; answer = null; });

describe('backup runs of several guests', () => {
  const log = ['INFO: starting new backup job: vzdump 100 101 102 103 --storage local', 'INFO: skip external VMs: 103',
    'INFO: Starting Backup of VM 100 (qemu)', 'INFO: Finished Backup of VM 100 (00:00:05)', 'INFO: Starting Backup of VM 101 (lxc)', 'ERROR: Backup of VM 101 failed - no space'];
  it('reads each guest from the log, and leaves out those on other nodes', () => {
    expect([...readRun(log, false)]).toEqual([['100', true], ['101', false], ['102', false]]);
    expect([...readRun(log.slice(0, 4), true)]).toEqual([['100', true]]);
  });
  it('leaves out guests a run never tried, once it got through its list', () => expect([...readRun([...log.filter((l) => !l.includes('skip')), 'INFO: Backup job finished with errors'], false)]).toEqual([['100', true], ['101', false]]));
  it('counts a guest whose backup never finished as failed', () => expect([...readRun(['INFO: Starting Backup of VM 100 (qemu)'], false)]).toEqual([['100', false]]));
  it('puts runs in order, reads a log once, and skips runs that go on', async () => {
    const t = (upid: string, starttime: number, o = {}) => ({ upid, node: 'n1', type: 'vzdump', starttime, endtime: starttime + 5, status: 'OK', ...o });
    const tasks = [t('c', 30, { id: '101' }), t('a', 10, { id: '', status: 'job errors' }), t('b', 20, { id: '', endtime: undefined })];
    const read = vi.fn(async () => log);
    const r = await backupOutcomes(tasks, read);
    expect(r.map(([id, o]) => [id, o.ok, o.task.upid])).toEqual([['100', true, 'a'], ['101', false, 'a'], ['102', false, 'a'], ['101', true, 'c']]);
    await backupOutcomes(tasks, read);
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('asking the guest agent', () => {
  const run = (uptime: number) => ({ status: 'running', uptime });
  it('asks only running VMs with the agent on', async () => {
    await agentAddresses('/a', false, run(9), 0); await agentAddresses('/a', true, { status: 'stopped' }, 0);
    expect(asked).toEqual([]);
  });
  it('asks a silent one less and less, and again at once after a restart', async () => {
    for (let s = 0; s < 3600; s += 15) await agentAddresses('/b', true, run(1000 + s), s);
    expect(asked.length).toBeLessThan(9);
    const n = asked.length;
    await agentAddresses('/b', true, run(5), 3601);
    expect(asked.length).toBe(n + 1);
  });
  it('gives the addresses', async () => {
    answer = { result: [{ name: 'lo', 'ip-addresses': [{ 'ip-address-type': 'ipv4', 'ip-address': '127.0.0.1' }] }, { name: 'eth0', 'ip-addresses': [{ 'ip-address-type': 'ipv4', 'ip-address': '192.0.2.5' }, { 'ip-address-type': 'ipv6', 'ip-address': 'fe80::1' }] }] };
    expect(await agentAddresses('/c', true, run(9), 0)).toEqual(['192.0.2.5']);
  });
});

describe('numbers and names', () => {
  it('uses the decimal sign of the language', () => {
    expect(['en', 'de', 'fr', 'es'].map((l) => decimal(2.84, 1, 0, l))).toEqual(['2.8', '2,8', '2,8', '2,8']);
    expect([decimal(1, 1, 1, 'de'), decimal(3), decimal(1234.5)]).toEqual(['1,0', '3', '1234.5']);
  });
  it('names a rollback', () => expect([taskName('vzrollback'), taskName('qmrollback')]).toEqual(['Roll back container', 'Roll back VM']));
});
