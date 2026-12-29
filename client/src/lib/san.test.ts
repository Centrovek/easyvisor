import { describe, it, expect } from 'vitest';
import { paths, usedBy, wwidCheck, entryParams, health } from './san';

it('counts paths against what there should be', () => { expect(paths({ 'paths-active': 2, 'paths-total': 2, 'paths-expected': 4 })).toBe('2 of 4 paths'); expect(paths({ 'paths-total': 1, 'paths-active': 1 })).toBe('1 of 1 path'); expect(paths({})).toBe(''); });
it('says who uses a LUN, storage first', () => { expect(usedBy({ 'used-by-storage': 'san', vgname: 'vg' })).toBe('storage san'); expect(usedBy({ usage: 'unused' })).toBe('free'); expect(usedBy({ usage: 'other', detail: 'ext4' })).toBe('ext4'); });
it('checks WWIDs', () => { expect(wwidCheck('3600a098038303053')).toBeUndefined(); expect(wwidCheck('-x')).toBeTruthy(); expect(wwidCheck('0:0')).toBeTruthy(); });
it('unknown states read as no report', () => expect(health('new-state')[1]).toBe('no report'));
describe('multipath entries', () => {
  const v = { alias: 'big', retry: 'n', tries: '12', expected: '', allnodes: '1' };
  it('adds', () => expect(entryParams(v, ['a'])).toEqual({ alias: 'big', 'no-path-retry': '12' }));
  it('clears what was emptied', () => expect(entryParams({ ...v, alias: '', retry: '' }, ['a'], { alias: 'x', nodes: 'a', digest: 'd' })).toEqual({ delete: 'alias,nodes', digest: 'd' }));
  it('limits to nodes', () => { expect(entryParams({ ...v, allnodes: '', n_b: '1' }, ['a', 'b']).nodes).toBe('b'); expect(() => entryParams({ ...v, allnodes: '' }, ['a'])).toThrow(); });
});
