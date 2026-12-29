// Saving a form must not drop what the form couldn't show: lists that failed
// to load, or things a user with limited rights doesn't see.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const answers: Record<string, unknown> = {};
const writes: [string, string, any][] = [];
vi.mock('./api', async (real) => ({
  ...(await real<typeof import('./api')>()),
  opt: async (p: string) => answers[p] ?? null,
  get: async (p: string) => { if (!(p in answers)) throw new Error('no answer'); return answers[p]; },
  write: async (m: string, p: string, d: any) => { writes.push([m, p, d]); return null; },
}));
vi.mock('../app/router.svelte', () => ({ go: () => {} })); // the router needs a page

import { form, type Opt, type Vals } from './form.svelte';
import { editGroup, editPool, editUser, setMembers } from './userforms';
import { zoneForm } from './sdnforms';

beforeEach(() => { for (const k of Object.keys(answers)) delete answers[k]; writes.length = 0; });
const field = (k: string) => form.spec!.fields.find((f) => f.k === k)!;
const choices = async (k: string) => { const o = field(k).options!; return ((typeof o === 'function' ? await o({}) : o) as Opt[]).map(([x]) => x); };
/** What the form holds when nothing is changed. */
const asIs = (): Vals => Object.fromEntries(form.spec!.fields.map((f) => [f.k, String(f.def ?? '')]));
const submit = (v: Vals) => form.spec!.submit(v, { files: {}, say: () => {}, onCancel: () => {} });

describe('choices that are saved but not listed', () => {
  it("keeps a group's members", async () => {
    answers['/access/users'] = [{ userid: 'a@pve' }];
    editGroup({ groupid: 'ops', users: 'a@pve,b@pve' });
    expect(await choices('users')).toEqual(['a@pve', 'b@pve']);
    await submit({ ...asIs(), comment: 'new' });
    expect(writes).toEqual([['PUT', '/access/groups/ops', { comment: 'new' }]]);
  });
  it("keeps a user's groups, and sends them only when they change", async () => {
    editUser({ userid: 'a@pve', groups: 'ops,dev' });
    expect(await choices('groups')).toEqual(['ops', 'dev']);
    await submit({ ...asIs(), groups: 'dev,ops' });
    expect(writes[0][2]).not.toHaveProperty('groups');
    await submit({ ...asIs(), groups: '' });
    expect(writes[1][2].groups).toBe('');
  });
  it("keeps a pool's guests and storage", async () => {
    editPool({ poolid: 'p', members: [{ vmid: 100, type: 'qemu' }, { type: 'storage', storage: 'nas' }] });
    expect([await choices('vms'), await choices('storage')]).toEqual([['100'], ['nas']]);
  });
  it("keeps a zone's nodes, exit nodes and other controllers", async () => {
    await zoneForm({ zone: 'z', type: 'evpn', controller: 'c1', 'vrf-vxlan': 10, nodes: 'n1,n2', exitnodes: 'n1', 'secondary-controllers': ['c2'] });
    await submit(asIs());
    expect(writes[0][2]).toMatchObject({ controller: 'c1', nodes: 'n1,n2', exitnodes: 'n1', 'secondary-controllers': ['c2'] });
    expect(writes[0][2]).not.toHaveProperty('delete');
  });
});

describe('group members', () => {
  it("changes one group and leaves a user's others alone", async () => {
    answers['/access/users?full=1'] = [{ userid: 'a@pve', groups: 'dev' }, { userid: 'b@pve', groups: 'dev,ops' }];
    await setMembers('ops', ['b@pve'], ['a@pve']);
    expect(writes.map((w) => w[2].groups)).toEqual(['dev,ops', 'dev']);
  });
  it("writes nothing when a user's groups aren't known", async () => {
    await expect(setMembers('ops', [], ['a@pve'])).rejects.toThrow('no answer');
    answers['/access/users?full=1'] = [{ userid: 'a@pve', groups: 'dev' }];
    await expect(setMembers('ops', [], ['a@pve', 'b@pve'])).rejects.toThrow('b@pve');
    expect(writes).toEqual([]);
  });
});
