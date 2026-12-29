// Which lines the graphs on a node's and a guest's page show, from Proxmox's
// own stats history (rrddata).
import { decimal, size } from './format';

export const RANGES = [['hour', 'Hour'], ['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year'], ['decade', '10 years']] as const;
export type Range = (typeof RANGES)[number][0];
export type Graph = { title: string; max?: number; fmt: (n: number) => string; series: { label: string; points: (number | null)[] }[] };

const percent = (n: number) => `${decimal(n)}%`;
const rate = (n: number) => `${size(n)}/s`;
type Row = Record<string, number | null | undefined>;

export function graphs(rows: Row[], kind: 'node' | 'guest'): Graph[] {
  const line = (label: string, f: (r: Row) => number | null | undefined) => ({ label, points: rows.map((r) => { const x = f(r); return x === undefined || x === null || Number.isNaN(x) ? null : x; }) });
  const v = (k: string, by = 1) => (r: Row) => (r[k] == null ? null : r[k]! * by);
  const top = (k: string) => Math.max(0, ...rows.map((r) => r[k] ?? 0)) || undefined;
  const out: Graph[] = kind === 'node'
    ? [
      { title: 'CPU', max: 100, fmt: percent, series: [line('used', v('cpu', 100)), line('waiting for disks', v('iowait', 100))] },
      { title: 'Load', fmt: (n) => decimal(n, 2, 2), series: [line('load', v('loadavg'))] },
      { title: 'Memory', max: top('memtotal'), fmt: size, series: [line('used', v('memused')), line('swap', v('swapused'))] },
      { title: 'Network', fmt: rate, series: [line('incoming', v('netin')), line('outgoing', v('netout'))] },
    ]
    : [
      { title: 'CPU', max: 100, fmt: percent, series: [line('used', v('cpu', 100))] },
      { title: 'Memory', max: top('maxmem'), fmt: size, series: [line('used', v('mem'))] },
      { title: 'Network', fmt: rate, series: [line('incoming', v('netin')), line('outgoing', v('netout'))] },
      { title: 'Disk', fmt: rate, series: [line('read', v('diskread')), line('written', v('diskwrite'))] },
    ];
  // a line without any data (no swap, say) only takes space
  return out.map((g) => ({ ...g, series: g.series.filter((s, i) => !i || s.points.some((p) => p != null)) }));
}
