import { beforeEach, expect, test, vi } from 'vitest';
import { kept, opt, setTransport, wentWrong } from './api';
import { denied, unread } from './rights.svelte';
import { guestDialog } from './confirm.svelte';

let answer: { status: number; json: any } | Error;
beforeEach(() => { vi.useFakeTimers(); setTransport(async () => { if (answer instanceof Error) throw answer; return answer; }); });
const ok = (data: unknown) => (answer = { status: 200, json: { data } });
const fail = (status: number, message = '') => (answer = { status, json: { data: null, message } });

test('a request that went wrong is not "there is none"', async () => {
  fail(500, 'partial read');
  expect(await opt('/cluster/ceph/status')).toBeNull();
  expect(unread('/cluster/ceph/status')).toBe(true);
  fail(500, 'binary not installed: /usr/bin/ceph-mon');
  await opt('/cluster/ceph/status');
  expect(unread('/cluster/ceph/status')).toBe(false);
  answer = new TypeError('Failed to fetch');
  await opt('/pools');
  expect(unread('/pools')).toBe(true);
  fail(403, 'Permission check failed');
  await opt('/pools');
  expect([unread('/pools'), denied('/pools')]).toEqual([false, true]);
});

test('what counts as an answer', () => {
  expect([wentWrong(0, ''), wentWrong(500, 'partial read'), wentWrong(595, ''), wentWrong(500, 'rados_connect failed - timed out')]).toEqual([true, true, true, true]);
  expect([wentWrong(501, ''), wentWrong(403, ''), wentWrong(400, ''), wentWrong(500, 'pveceph configuration not initialized'), wentWrong(500, "storage 'x' does not exist")]).toEqual([false, false, false, false, false]);
});

test('the last answer stands in for a while, but not after a refusal', async () => {
  ok([1]); await kept('/a');
  fail(500, 'partial read');
  expect(await kept('/a')).toEqual([1]);
  vi.advanceTimersByTime(6 * 60000);
  expect(await kept('/a')).toBeNull();
  ok([2]); await kept('/a');
  fail(403); expect(await kept('/a')).toBeNull();
  fail(500); expect(await kept('/a')).toBeNull();
});

test('the destroy question says how old the last backup is, or that it is not known', () => {
  const f = { running: false, critical: false, protection: false, ha: false, snapshots: 0, busy: [] }, now = 1e9;
  const facts = (x: object) => guestDialog('destroy', 'VM', 'web', { ...f, lastBackup: null, ...x }, now).facts!.map((y) => y.t);
  expect(facts({ lastBackup: now - 90000 })).toContain('Last backup 1 day ago');
  expect(facts({})).toContain('Never backed up');
  expect(facts({ unread: true })).toContain("Couldn't check whether it has backups");
});
