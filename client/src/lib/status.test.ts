import { test, expect, vi } from 'vitest';
vi.mock('./cluster.svelte', () => ({ cluster: { resources: [{ type: 'node', node: 'n1', status: 'online' }, { type: 'node', node: 'n2', status: 'offline' }, { type: 'node', node: 'n3', status: 'unknown' }] } }));
import { statusOf } from './status';

const g = (o: object) => ({ type: 'qemu', id: 'qemu/1', vmid: 1, node: 'n1', status: 'running', ...o });
test('status dots follow the seven states', () => {
  expect(statusOf({ type: 'node', id: 'node/n1', node: 'n1', status: 'online' }).dot).toBe('');
  expect(statusOf({ type: 'node', id: 'node/n2', node: 'n2', status: 'offline' }).dot).toBe('x');
  expect(statusOf({ type: 'node', id: 'node/n3', node: 'n3', status: 'unknown' })).toEqual({ dot: 'w', text: 'state unknown' });
  expect(statusOf(g({ node: 'n3', status: 'unknown' })).text).toBe("state unknown (n3 doesn't report it)");
  expect(statusOf(g({ node: 'n2', status: 'unknown' })).text).toBe('state unknown (n2 is offline)');
  expect(statusOf(g({})).dot).toBe('');
  expect(statusOf(g({ status: 'stopped' })).dot).toBe('o');
  expect(statusOf(g({ node: 'n2' })).dot).toBe('x');
  expect(statusOf(g({ hastate: 'error' })).dot).toBe('b');
  expect(statusOf(g({ hastate: 'fence' })).dot).toBe('w');
  expect(statusOf(g({ status: 'paused' })).dot).toBe('m');
  expect(statusOf(g({ status: 'stopped', lock: 'suspended' }))).toEqual({ dot: 'm', text: 'hibernated' });
  expect(statusOf(g({ lock: 'migrate' })).dot).toBe('u');
  expect(statusOf(g({ lock: 'backup' })).dot).toBe('u');
  expect(statusOf(undefined).dot).toBe('x');
});
