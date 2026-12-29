import { describe, expect, it } from 'vitest';
import { cores, falseZero, fromStatus, KEEP, LiveStats, mean, most, rate, rows, type Metric, type Sample } from './livestats';

const m = (id: string, metric: string, timestamp: number, value: number): Metric => ({ id, metric, timestamp, value });

describe('figures from Proxmox’s short history', () => {
  it('puts the figures of one moment together, whatever order they come in', () => {
    const s = new LiveStats();
    s.addMetrics([m('node/a', 'cpu_current', 1010, 0.5), m('node/a', 'cpu_max', 1000, 8), m('node/a', 'cpu_current', 1000, 0.25), m('storage/a/local', 'disk_used', 1010, 1)]);
    expect(s.samples('node/a')).toEqual([{ t: 1000, maxcpu: 8, cpu: 0.25 }, { t: 1010, cpu: 0.5 }]);
    expect(s.ids('node')).toEqual(['node/a']);
    expect(s.newest).toBe(1010);
  });
  it('takes the same reading twice without doubling it', () => {
    const s = new LiveStats();
    s.addMetrics([m('node/a', 'cpu_current', 1000, 0.5)]);
    s.addMetrics([m('node/a', 'cpu_current', 1000, 0.5)]);
    expect(s.samples('node/a')).toHaveLength(1);
  });
  it('drops what is older than Proxmox itself keeps', () => {
    const s = new LiveStats();
    s.addMetrics([m('qemu/1', 'cpu_current', 1000, 0.5), m('node/a', 'cpu_current', 1000 + KEEP * 2, 0.5)]);
    expect(s.ids('qemu')).toEqual([]);
  });
  it('asks again from the slowest node that still answers, not from one that is gone', () => {
    const s = new LiveStats();
    s.addMetrics([m('node/gone', 'uptime', 1000, 1), m('node/slow', 'uptime', 1493, 1), m('node/a', 'uptime', 1500, 1)]);
    expect(s.since()).toBe(1493);
  });
});

describe('traffic', () => {
  const list = (v: [number, number][]) => v.map(([t, netin]) => ({ t, netin }));
  it('is per second between two readings', () => expect(rate(list([[0, 100], [10, 1100]]), 1, 'netin')).toBe(100));
  it('is unknown for the first reading, after a restart, and across a gap', () => {
    expect(rate(list([[0, 100]]), 0, 'netin')).toBeNull();
    expect(rate(list([[0, 100], [10, 20]]), 1, 'netin')).toBeNull();
    expect(rate(list([[0, 100], [300, 1100]]), 1, 'netin')).toBeNull();
  });
  it('is unknown where a live reading joins the recorded ones', () => expect(rate([{ t: 0, netin: 0 }, { t: 1, netin: 100, joined: true }], 1, 'netin')).toBeNull());
  it('is unknown now for a guest that stopped a while ago', () => {
    const s = new LiveStats();
    s.addMetrics([m('qemu/1', 'net_in', 1000, 0), m('qemu/1', 'net_in', 1010, 500), m('node/a', 'uptime', 1010, 1)]);
    expect(s.rateNow('qemu/1', 'netin')).toBe(50);
    s.addMetrics([m('node/a', 'uptime', 1100, 1)]);
    expect(s.rateNow('qemu/1', 'netin')).toBeNull();
  });
});

describe('several nodes in one line', () => {
  it('counts a node that hasn’t reported yet with its last reading, but not for long', () => {
    const s = new LiveStats();
    const cpu = (id: string, t: number, v: number) => s.add(id, { t, cpu: v, maxcpu: 4 });
    for (const t of [1003, 1013, 1023, 1033, 1043]) cpu('node/a', t, 0.5);
    cpu('node/b', 1008, 1); // then it goes away
    const line = s.series(['node/a', 'node/b'], 40, cores);
    expect(line).toEqual([null, null, 6, 2, 2]); // the start of the memory is left out
    expect(s.times(40)).toEqual([1000, 1010, 1020, 1030, 1040]);
    expect(s.series(['node/a', 'node/b'], 40, cores, most)[2]).toBe(4);
    expect(s.series(['node/a', 'node/b'], 40, cores, mean)[2]).toBe(3);
  });
  it('has no value where nothing was read', () => {
    const s = new LiveStats();
    s.add('node/a', { t: 1040, cpu: 1 });
    expect(s.series(['node/a'], 20, cores)).toEqual([null, null, 1]);
  });
});

describe('without the right to the history, from the cluster list', () => {
  const row = (uptime: number, netin: number) => [{ id: 'qemu/1', status: 'running', cpu: 0.1, uptime, netin }];
  it('takes a reading only when Proxmox has a new one, and spaces them by uptime', () => {
    const s = new LiveStats();
    s.addList(row(100, 0), 1000);
    s.addList(row(100, 0), 1005);
    s.addList(row(110, 1000), 1013);
    expect(s.samples('qemu/1').map((x) => x.t)).toEqual([1000, 1010]);
    expect(s.rateNow('qemu/1', 'netin')).toBe(100);
  });
  it('starts over after a restart', () => {
    const s = new LiveStats();
    s.addList(row(100, 9000), 1000);
    s.addList(row(5, 10), 1010);
    expect(s.rateNow('qemu/1', 'netin')).toBeNull();
  });
  it('leaves out what isn’t running', () => {
    const s = new LiveStats();
    s.addList([{ id: 'qemu/1', status: 'stopped', uptime: 0 }, { id: 'storage/a/b', status: 'available' }], 1000);
    expect(s.ids('qemu')).toEqual([]);
  });
});

describe('a state read every 2 seconds', () => {
  /** Which of these CPU figures, read every 2 seconds, are left out. */
  const leftOut = (kind: 'node' | 'guest', cpu: number[]) => {
    const list: Sample[] = [];
    return cpu.map((c, i) => {
      const s: Sample = { t: i * 2, cpu: c }, no = falseZero(list, s, kind);
      list.push(no ? { ...s, cpu: undefined } : s);
      return no;
    });
  };
  it('leaves out every 0% CPU of a node, however many new workers answer in a row', () => {
    expect(leftOut('node', [0.4, 0, 0, 0, 0, 0, 0.5])).toEqual([false, true, true, true, true, true, false]);
    expect(leftOut('node', [0, 0, 0.5])).toEqual([true, true, false]);
  });
  it('leaves out a guest’s 0% after real use, but believes it when it lasts', () => {
    expect(leftOut('guest', [0.4, 0, 0, 0, 0, 0, 0.5])).toEqual([false, true, true, true, true, true, false]);
    const idle = leftOut('guest', [0.4, ...Array(20).fill(0)]);
    expect(idle.slice(1, 15)).toEqual(Array(14).fill(true));
    expect(idle.slice(15)).toEqual(Array(6).fill(false));
    expect(leftOut('guest', [0, 0])).toEqual([false, false]);
  });
  it('has the names of the long history', () => {
    const a = fromStatus({ cpu: 0.5, wait: 0.1, loadavg: ['1.50', '1', '1'], memory: { used: 5, total: 10 }, swap: { total: 0, used: 0 }, uptime: 9 }, 'node', 100);
    expect(rows([a], 'node')[0]).toMatchObject({ time: 100, cpu: 0.5, iowait: 0.1, loadavg: 1.5, memused: 5, memtotal: 10, netin: null });
    expect(rows([a], 'node')[0].swapused).toBeUndefined();
    const off = fromStatus({ status: 'stopped', cpu: 0, mem: 0, cpus: 2, maxmem: 10 }, 'guest', 100);
    expect(off.cpu).toBeUndefined();
  });
});
