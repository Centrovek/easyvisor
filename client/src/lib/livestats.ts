// Usage figures of nodes and guests over the last half hour, from two sources:
// Proxmox's own short history (/cluster/metrics/export, one reading every 10
// seconds for 30 minutes) and, for users who may not read that, the cluster
// list. A later source, such as a server that pushes, only has to call add().
export type Figures = {
  /** Share of its cores, 0 to 1. */ cpu?: number; maxcpu?: number; iowait?: number; loadavg?: number;
  mem?: number; maxmem?: number; swapused?: number; swaptotal?: number; uptime?: number;
  /** These count up from the start; rate() makes them per second. */ netin?: number; netout?: number; diskread?: number; diskwrite?: number;
};
export type Counter = 'netin' | 'netout' | 'diskread' | 'diskwrite';
export type Sample = Figures & { /** Unix time in seconds */ t: number; /** its clock was matched to the one before by whole seconds: too coarse for traffic between the two */ joined?: boolean };
export type Metric = { id: string; metric: string; timestamp: number; value: number };

/** How long Proxmox itself keeps its 10-second readings. */
export const KEEP = 1800;
export const STEP = 10;
/** Further apart than this, two readings don't belong to one line. */
const GAP = 45;

const NAMES: Record<string, keyof Figures> = {
  cpu_current: 'cpu', cpu_max: 'maxcpu', cpu_iowait: 'iowait', cpu_avg1: 'loadavg', mem_used: 'mem', mem_total: 'maxmem', swap_used: 'swapused', swap_total: 'swaptotal', uptime: 'uptime',
  net_in: 'netin', net_out: 'netout', disk_read: 'diskread', disk_write: 'diskwrite',
};

export class LiveStats {
  #of = new Map<string, Sample[]>();
  /** The newest reading of anything. */
  newest = 0;

  add(id: string, s: Sample) {
    let list = this.#of.get(id);
    if (!list) this.#of.set(id, (list = []));
    let i = list.length;
    while (i && list[i - 1].t > s.t) i--;
    if (i && list[i - 1].t === s.t) Object.assign(list[i - 1], s);
    else list.splice(i, 0, s);
    if (s.t > this.newest) this.newest = s.t;
  }

  /** What /cluster/metrics/export returned: one entry per figure. */
  addMetrics(data: Metric[]) {
    const rows = new Map<string, { id: string; s: Sample }>();
    for (const m of data) {
      const k = NAMES[m.metric];
      if (!k || !/^(node|qemu|lxc)\//.test(m.id)) continue;
      const key = `${m.id} ${m.timestamp}`;
      let r = rows.get(key);
      if (!r) rows.set(key, (r = { id: m.id, s: { t: m.timestamp } }));
      r.s[k] = m.value;
    }
    for (const { id, s } of rows.values()) this.add(id, s);
    this.#trim();
  }

  /** The cluster list, read at `now`. It changes every 10 seconds: the uptime tells whether, and by how much. */
  addList(rows: ({ id: string; status?: string } & Figures)[], now: number) {
    for (const r of rows) {
      if (!/^(node|qemu|lxc)\//.test(r.id) || (r.status !== 'running' && r.status !== 'online')) continue;
      const last = this.#of.get(r.id)?.at(-1);
      const on = last ? (r.uptime ?? 0) - (last.uptime ?? 0) : 0;
      if (last && on === 0) continue;
      const t = last && on > 0 && Math.abs(last.t + on - now) < STEP * 1.5 ? last.t + on : now;
      if (last && t <= last.t) continue;
      const { cpu, maxcpu, mem, maxmem, uptime, netin, netout, diskread, diskwrite } = r;
      this.add(r.id, { t, cpu, maxcpu, mem, maxmem, uptime, netin, netout, diskread, diskwrite });
    }
    this.#trim();
  }

  #trim() {
    for (const [id, list] of this.#of) {
      const i = list.findIndex((s) => s.t >= this.newest - KEEP - STEP);
      if (i < 0) this.#of.delete(id);
      else if (i) list.splice(0, i);
    }
  }

  clear() { this.#of.clear(); this.newest = 0; }
  ids(type: string) { return [...this.#of.keys()].filter((id) => id.startsWith(type + '/')); }
  samples(id: string): Sample[] { return this.#of.get(id) ?? []; }

  /** From where to ask for more: the oldest "last reading" among the nodes that still answer. */
  since() { return Math.min(this.newest, ...this.ids('node').map((id) => this.samples(id).at(-1)!.t).filter((t) => t > this.newest - 60)); }

  /** A guest's or node's traffic now, in bytes per second; null when it isn't known. */
  rateNow(id: string, k: Counter): number | null {
    const l = this.samples(id);
    return l.length && l.at(-1)!.t > this.newest - GAP ? rate(l, l.length - 1, k) : null;
  }

  /**
   * One value per 10 seconds for the last `seconds`, made from all of `ids` with `join`. Nodes report at
   * different moments, so one that hasn't yet counts with its last reading for up to two steps.
   */
  series(ids: string[], seconds: number, value: (list: Sample[], i: number) => number | null, join: (v: number[]) => number = sum): (number | null)[] {
    const end = Math.floor(this.newest / STEP), n = Math.ceil(seconds / STEP) + 1, start = end - n + 1;
    const at: number[][] = Array.from({ length: n }, () => []);
    for (const id of ids) {
      const l = this.samples(id), own: (number | null)[] = Array(n).fill(null);
      l.forEach((s, i) => {
        const b = Math.floor(s.t / STEP) - start, v = value(l, i);
        if (v != null) for (let j = Math.max(b, 0); j <= b + 2 && j < n; j++) own[j] = v;
      });
      own.forEach((v, j) => { if (v != null) at[j].push(v); });
    }
    // Where Proxmox's memory begins, some nodes have a reading and others don't yet: too little to add up.
    let first = Infinity;
    for (const l of this.#of.values()) first = Math.min(first, l[0].t);
    const from = first < (start + 2) * STEP ? Math.ceil(first / STEP) + 1 : 0;
    return at.map((v, j) => (v.length && start + j >= from ? join(v) : null));
  }
  /** When each value of series() was. */
  times(seconds: number): number[] {
    const end = Math.floor(this.newest / STEP), n = Math.ceil(seconds / STEP) + 1;
    return Array.from({ length: n }, (_, i) => (end - n + 1 + i) * STEP);
  }
}

export const sum = (v: number[]) => v.reduce((a, x) => a + x, 0);
export const most = (v: number[]) => Math.max(...v);
export const mean = (v: number[]) => sum(v) / v.length;

/** Bytes per second between a reading and the one before; null after a restart or a gap. */
export function rate(list: Sample[], i: number, k: Counter): number | null {
  const a = list[i - 1], b = list[i];
  if (a?.[k] == null || b?.[k] == null || b[k]! < a[k]! || b.joined || b.t <= a.t || b.t - a.t > GAP) return null;
  return (b[k]! - a[k]!) / (b.t - a.t);
}
/** Cores in use. */
export const cores = (l: Sample[], i: number) => (l[i].cpu == null ? null : l[i].cpu! * (l[i].maxcpu || 1));
export const memory = (l: Sample[], i: number) => l[i].mem ?? null;
export const cpuShare = (l: Sample[], i: number) => (l[i].cpu == null ? null : l[i].cpu! * 100);
export const memShare = (l: Sample[], i: number) => (l[i].mem == null || !l[i].maxmem ? null : (l[i].mem! / l[i].maxmem!) * 100);

/** What /nodes/…/status or a guest's /status/current answers, as a reading. */
export function fromStatus(s: any, kind: 'node' | 'guest', t: number): Sample {
  return kind === 'node'
    ? { t, cpu: s.cpu, maxcpu: s.cpuinfo?.cpus, iowait: s.wait, loadavg: s.loadavg ? +s.loadavg[0] : undefined, mem: s.memory?.used, maxmem: s.memory?.total, swapused: s.swap?.used, swaptotal: s.swap?.total, uptime: s.uptime }
    : { t, ...(s.status === 'running' ? { cpu: s.cpu, mem: s.mem, netin: s.netin, netout: s.netout, diskread: s.diskread, diskwrite: s.diskwrite } : {}), maxcpu: s.cpus, maxmem: s.maxmem, uptime: s.uptime };
}

/** How long new workers can go on answering 0. */
const WARMUP = 30;
/**
 * Proxmox measures CPU between two questions, in each of its worker processes by itself. A new worker
 * answers exactly 0 until it has measured, which takes up to 10 seconds on a node with one core, and
 * several can be new at once. A node is never at exactly 0, so there every 0 is left out. A guest can
 * be: its 0 counts once it has lasted longer than that since the last real use.
 */
export function falseZero(list: Sample[], s: Sample, kind: 'node' | 'guest'): boolean {
  if (s.cpu !== 0) return false;
  if (kind === 'node') return true;
  const last = list.filter((x) => x.cpu != null).at(-1);
  return !!last && last.cpu! > 0 && s.t - last.t < WARMUP;
}

/** Readings under the names Proxmox's long history uses, so the same graphs can show them. */
export function rows(list: Sample[], kind: 'node' | 'guest') {
  return list.map((s, i) => ({
    time: s.t, cpu: s.cpu, iowait: s.iowait, loadavg: s.loadavg, swapused: s.swaptotal ? s.swapused : undefined,
    ...(kind === 'node' ? { memused: s.mem, memtotal: s.maxmem } : { mem: s.mem, maxmem: s.maxmem }),
    netin: rate(list, i, 'netin'), netout: rate(list, i, 'netout'), diskread: rate(list, i, 'diskread'), diskwrite: rate(list, i, 'diskwrite'),
  }));
}
