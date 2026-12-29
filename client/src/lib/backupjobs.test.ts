import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { (globalThis as any).document = { cookie: 'PVEAuthCookie=PVE:root@pam:x' }; (globalThis as any).location = { protocol: 'https:' }; });
import { setTransport } from './api';
import { covers, jobFor, runParams } from './backupjobs';
import { cluster } from './cluster.svelte';
import { closeDialog, dialog } from './confirm.svelte';
import { editBackupJob, removeTag, runBackupJob } from './editors';
import { form, type Vals } from './form.svelte';

const g = (vmid: number, node = 'n1', pool?: string) => ({ type: 'qemu', id: 'qemu/' + vmid, vmid, node, pool, name: 'g' + vmid, status: 'running', tags: 'web;db' });
let sent: { path: string; body: Vals }[] = [];
let answer = (_path: string): { status: number; json: any } => ({ status: 200, json: { data: null } });
beforeEach(() => {
  sent = [];
  answer = () => ({ status: 200, json: { data: null } });
  setTransport(async (method, path, init) => {
    if (path === '/access/ticket') return { status: 200, json: { data: { ticket: 'PVE:root@pam:x', CSRFPreventionToken: 't' } } };
    if (method !== 'GET') sent.push({ path, body: Object.fromEntries(new URLSearchParams(init.body)) });
    return answer(path);
  });
  cluster.resources = [g(100), g(101), g(102, 'n2', 'prod')];
});
const yes = async (p: Promise<unknown>) => { await Promise.resolve(); closeDialog(true); await p; };

describe('what a job covers', () => {
  it('every guest, minus the excluded ones', () => {
    expect(covers({ all: 1 }, g(100))).toBe(true);
    expect(covers({ all: 1, exclude: '100,101' }, g(101))).toBe(false);
  });
  it('a pool', () => {
    expect(covers({ pool: 'prod' }, g(102, 'n2', 'prod'))).toBe(true);
    expect(covers({ pool: 'prod' }, g(100))).toBe(false);
  });
  it('a list, on one node only when the job says so', () => {
    expect(covers({ vmid: '100, 102' }, g(102))).toBe(true);
    expect(covers({ vmid: '10' }, g(100))).toBe(false);
    expect(covers({ all: 1, node: 'n2' }, g(100))).toBe(false);
  });
  it('skips jobs that are off', () => {
    expect(jobFor([{ id: 'a', all: 1, enabled: 0 }, { id: 'b', vmid: '100' }], g(100))?.id).toBe('b');
    expect(jobFor([{ id: 'a', all: 1, enabled: 0 }], g(100))).toBeUndefined();
  });
});

describe('running a job now', () => {
  it('leaves out excluded guests and keeps the settings of the job', async () => {
    await yes(runBackupJob({ id: 'j', all: 1, exclude: '101', storage: 's', schedule: 'daily', comment: 'c', 'prune-backups': { 'keep-last': '3', 'keep-daily': '7' }, 'notes-template': '{{guestname}}' }));
    expect(sent).toEqual([
      { path: '/nodes/n1/vzdump', body: { vmid: '100', storage: 's', mode: 'snapshot', 'prune-backups': 'keep-last=3,keep-daily=7', 'notes-template': '{{guestname}}' } },
      { path: '/nodes/n2/vzdump', body: { vmid: '102', storage: 's', mode: 'snapshot', 'prune-backups': 'keep-last=3,keep-daily=7', 'notes-template': '{{guestname}}' } }]);
  });
  it('runs a pool job for the guests in the pool', async () => {
    await yes(runBackupJob({ id: 'j', pool: 'prod', storage: 's' }));
    expect(sent).toEqual([{ path: '/nodes/n2/vzdump', body: { vmid: '102', storage: 's', mode: 'snapshot' } }]);
  });
  it('says so when no guest is left to back up', async () => {
    const p = runBackupJob({ id: 'j', pool: 'gone', storage: 's' });
    await yes(p);
    expect(sent).toEqual([]);
    expect(dialog.current?.body).toContain('no guest');
  });
  it('never sends what belongs to the schedule', () => {
    expect(runParams({ id: 'x', type: 'vzdump', schedule: 'daily', enabled: 1, 'next-run': 1, comment: 'c', 'repeat-missed': 1, node: 'n1', storage: 's', fleecing: { enabled: 1, storage: 'f' } }, [1]))
      .toEqual({ mode: 'snapshot', storage: 's', fleecing: 'enabled=1,storage=f', vmid: '1' });
  });
});

describe('changing a job', () => {
  const save = async (j: any, change: Vals = {}) => {
    editBackupJob(j);
    const f = form.spec!, v = Object.fromEntries(f.fields.map((x) => [x.k, String(x.def ?? '')]));
    const all = { ...v, ...change };
    await f.submit(Object.fromEntries(f.fields.filter((x) => !x.show || x.show(all)).map((x) => [x.k, all[x.k]])), {} as any);
    return sent[0].body;
  };
  it('keeps every keep rule, whatever changes', async () => {
    const j = { id: 'j', all: 1, storage: 's', schedule: 'daily', 'prune-backups': { 'keep-last': '3', 'keep-daily': '7', 'keep-monthly': '6' } };
    const b = await save(j, { comment: 'x' });
    expect(b.comment).toBe('x');
    expect(b['prune-backups']).toBeUndefined(); // not sent, so it stays
    sent = [];
    expect((await save(j, { 'keep-last': '5' }))['prune-backups']).toBe('keep-last=5,keep-daily=7,keep-monthly=6');
  });
  it('leaves keep-all alone, and goes back to the rules of the storage when emptied', async () => {
    const b = await save({ id: 'j', all: 1, storage: 's', 'prune-backups': { 'keep-all': '1' } });
    expect(b['prune-backups']).toBeUndefined();
    expect(b.delete ?? '').not.toContain('prune-backups');
    sent = [];
    expect((await save({ id: 'j', all: 1, storage: 's', 'prune-backups': 'keep-last=3' }, { 'keep-last': '' })).delete).toContain('prune-backups');
  });
  it('keeps a pool job a pool job', async () => {
    const b = await save({ id: 'j', pool: 'prod', storage: 's' });
    expect(b.pool).toBe('prod');
    expect(b).not.toHaveProperty('vmid');
    expect(b).not.toHaveProperty('all');
  });
  it('drops the exceptions when it turns into a list', async () => {
    const b = await save({ id: 'j', all: 1, exclude: '101', storage: 's' }, { which: 'some', vmid: '100, 102' });
    expect(b).toMatchObject({ vmid: '100,102', all: '0' });
    expect(b.delete.split(',')).toContain('exclude');
  });
});

describe('removing a tag', () => {
  const settings = (p: string) => ({ status: 200, json: { data: { tags: cluster.resources.find((r) => p.includes(`/${r.vmid}/`))?.tags } } });
  it('never sends tags and delete=tags together', async () => {
    cluster.resources = [{ ...g(100), tags: 'web' }, { ...g(101), tags: 'web;db' }];
    answer = settings;
    await yes(removeTag('web'));
    expect(sent.map((x) => x.body)).toEqual([{ delete: 'tags' }, { tags: 'db' }]);
  });
  it('keeps to the tags the guest has now, not those of the last refresh', async () => {
    answer = (p) => ({ status: 200, json: { data: /config$/.test(p) ? { tags: 'web' } : null } });
    cluster.resources = [{ ...g(100), tags: 'web;db' }];
    await yes(removeTag('web'));
    expect(sent.map((x) => x.body)).toEqual([{ delete: 'tags' }]);
  });
  it('goes on after a guest that refuses, and names it', async () => {
    answer = (p) => (p.includes('/100/') ? { status: 403, json: { message: 'no' } } : settings(p));
    await yes(removeTag('web'));
    expect(sent.map((x) => x.path)).toContain('/nodes/n1/qemu/101/config');
    expect(dialog.current?.body).toContain('g100');
  });
});
