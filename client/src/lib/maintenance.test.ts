import { describe, it, expect } from 'vitest';
import { command, maintDialog, maintOf, splitGuests } from './maintenance';
import type { Res } from './cluster.svelte';

const vm = (vmid: number, o: Partial<Res> = {}): Res => ({ type: 'qemu', id: `qemu/${vmid}`, vmid, name: `vm${vmid}`, node: 'n1', status: 'running', ...o });
const ct = (vmid: number, o: Partial<Res> = {}): Res => vm(vmid, { type: 'lxc', id: `lxc/${vmid}`, name: `ct${vmid}`, ...o });
const none = { moves: [], off: [], rest: [] };
const text = (d: ReturnType<typeof maintDialog>) => (d.facts ?? []).map((f) => f.t).join('\n');

describe('maintOf', () => {
  const lrm = (o = {}) => ({ type: 'lrm', node: 'n1', status: 'n1 (idle, Wed)', ...o });
  it('knows the API is there from the fields 9.3 added', () => {
    expect(maintOf([lrm()], 'n1')).toMatchObject({ known: true, api: false, requested: false });
    expect(maintOf([lrm({ 'maintenance-requested': 0 })], 'n1')).toMatchObject({ api: true, requested: false, queued: false, active: false });
    expect(maintOf([lrm({ 'maintenance-requested': 1, 'maintenance-request-queued': 1 })], 'n1')).toMatchObject({ requested: true, queued: true });
  });
  it('falls back to the effect on older versions', () => {
    expect(maintOf([lrm({ status: 'n1 (maintenance mode, Wed)' })], 'n1')).toMatchObject({ api: false, active: true, requested: true });
    expect(maintOf([lrm()], 'n1', 'maintenance')).toMatchObject({ active: true, requested: true });
  });
  it("doesn't take a shutdown's maintenance for a request", () => {
    expect(maintOf([lrm({ 'maintenance-requested': 0 })], 'n1', 'maintenance')).toMatchObject({ active: true, requested: false });
  });
  it("isn't fooled by other nodes or a node's name", () => {
    expect(maintOf([{ type: 'lrm', node: 'n2', status: 'n2 (maintenance mode, Wed)' }], 'n1')).toMatchObject({ known: false, active: false });
    expect(maintOf([{ type: 'lrm', node: 'maintenance1', status: 'maintenance1 (idle, Wed)' }], 'maintenance1').active).toBe(false);
  });
  it('sees HA disarmed or disarming', () => {
    const at = (s: string) => maintOf([lrm(), { type: 'fencing', 'armed-state': s }], 'n1').disarmed;
    expect([at('armed'), at('disarming'), at('disarmed')]).toEqual([false, true, true]);
  });
});

it('splits guests by what HA does with them', () => {
  const s = splitGuests([vm(1), ct(2), vm(3), vm(4), ct(5)], [{ sid: 'vm:1', state: 'started' }, { sid: 'ct:2' }, { sid: 'vm:3', state: 'stopped' }, { sid: 'vm:4', state: 'ignored' }]);
  expect([s.moves, s.off, s.rest].map((l) => l.map((g) => g.vmid))).toEqual([[1, 2], [3], [4, 5]]);
});

describe('maintDialog', () => {
  it('says what moves, restarts and stays', () => {
    const t = text(maintDialog(true, 'n1', { moves: [vm(1), ct(2)], off: [], rest: [vm(3), vm(4, { status: 'stopped' })] }, 2, false));
    expect(t).toMatch(/HA moves 2 guests to other nodes: vm1, ct2/);
    expect(t).toMatch(/restart when they move: ct2/);
    expect(t).toMatch(/1 running guest not managed by HA will stay on n1: vm3/);
    expect(t).not.toMatch(/vm4/);
  });
  it('warns when there is nowhere to go', () => expect(text(maintDialog(true, 'n1', { ...none, moves: [vm(1)] }, 0, false))).toMatch(/No other node can take 1 HA guest: vm1/));
  it('wants the name typed only when a critical container would restart', () => {
    const level = (g: Res) => maintDialog(true, 'n1', { ...none, moves: [g] }, 1, false).level;
    expect([level(vm(1, { tags: 'critical' })), level(ct(1)), level(ct(1, { tags: 'web;critical' }))]).toEqual(['quick', 'quick', 'typed']);
  });
  it('says when nothing moves back yet', () => {
    expect(text(maintDialog(false, 'n1', none, 1, true))).toMatch(/disarmed/);
    expect(text(maintDialog(false, 'n1', none, 1, false))).not.toMatch(/disarmed/);
  });
});

it('builds the command for older versions', () => expect(command('n1', false)).toBe('ha-manager crm-command node-maintenance disable n1'));
