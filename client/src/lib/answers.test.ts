import { describe, expect, it } from 'vitest';
import { tidy, undoTwice } from './answers';

const twice = (s: string) => String.fromCharCode(...new TextEncoder().encode(s));

describe("putting Proxmox's answers right", () => {
  it('makes text that was encoded twice readable, and leaves the rest', () => {
    for (const s of ['✔️ Cluster is quorate', '🚀 Größe', 'plain', '']) expect(undoTwice(twice(s))).toBe(s);
    for (const s of ['Größe', 'ça marche', '✔ done', '« oui »']) expect(undoTwice(s)).toBe(s);
  });
  it('does so in logs and tasks only', () => {
    const t = twice('✔ ok');
    expect(tidy('/nodes/n/tasks/UPID%3Ax/log?start=0', [{ n: 1, t }])).toEqual([{ n: 1, t: '✔ ok' }]);
    expect(tidy('/nodes/n/tasks/UPID%3Ax/status', { status: 'stopped', exitstatus: t, pid: 3 })).toEqual({ status: 'stopped', exitstatus: '✔ ok', pid: 3 });
    expect(tidy('/nodes/n/journal?lastentries=5', [t])).toEqual(['✔ ok']);
    expect(tidy('/nodes/n/lxc/100/config', { description: t })).toEqual({ description: t });
    expect(tidy('/nodes/n/tasks/x/log', null)).toBe(null);
  });
  it('lists storages in one order', () => {
    const l = [{ storage: 'zfs' }, { storage: 'ceph' }, { storage: 'local' }];
    for (const p of ['/storage', '/nodes/n/storage?content=images&enabled=1']) expect(tidy(p, l).map((s: any) => s.storage)).toEqual(['ceph', 'local', 'zfs']);
    expect(tidy('/nodes/n/storage/zfs/content', l)).toBe(l);
  });
});
