import { expect, it } from 'vitest';
import { bitsOf, cutNames, type Bit } from './naming';
import { pieces } from './langrules';
import type { Res } from './cluster.svelte';

const g = (vmid: number, name: string) => ({ type: 'qemu', id: `qemu/${vmid}`, vmid, name, node: 'pve1', status: 'running' }) as Res;
const all = [{ type: 'node', id: 'node/pve1', node: 'pve1', status: 'online' } as Res, { type: 'node', id: 'node/pve2', node: 'pve2', status: 'online' } as Res, g(1, 'backup'), g(2, 'photos'), g(3, 'twin'), g(4, 'twin')];
const made: Record<string, [string, string[]]> = {
  'Delete the backup from pve1?': ['Delete the backup from {0}?', ['pve1']],
  'Back up photos (2), backup': ['Back up {0}', ['photos (2), backup']],
  'Delete “photos”?': ['Delete “{0}”?', ['photos']],
  'It moves to pve2. Go on?': ['{0} Go on?', ['It moves to pve2.']], 'It moves to pve2.': ['It moves to {0}.', ['pve2']],
  'Stop twin?': ['Stop {0}?', ['twin']],
};
const of = (t: string) => (made[t] ? pieces(...made[t]) : null);
const show = (l: Bit[]) => l.map((b) => (typeof b === 'string' ? b : `[${b.r.id}${b.id ? ' id' : ''}]`)).join('');

it('finds names of nodes and guests in what was put into a sentence, not in its own words', () => {
  const says = (t: string, now = '', about = '') => show(bitsOf(t, all, now, about, of));
  expect(says('Delete the backup from pve1?')).toBe('Delete the backup from [node/pve1]?');
  expect(says('Back up photos (2), backup')).toBe('Back up [qemu/2 id] [qemu/1]');
  expect(says('Delete “photos”?')).toBe('Delete “photos”?');
  expect(says('It moves to pve2. Go on?')).toBe('It moves to [node/pve2]. Go on?');
  expect(says('photos')).toBe('photos');
  // too short to be a sentence of its own, so the dialog says what it is about
  expect(says('Restart photos?', '', 'photos')).toBe('Restart [qemu/2]?');
  expect(says('Restart photosync?', '', 'photos')).toBe('Restart photosync?');
  // two guests with one name: only the one the page is about is certain
  expect(says('Stop twin?')).toBe('Stop twin?');
  expect(says('Stop twin?', '4')).toBe('Stop [qemu/4]?');
});

it('finds names inside one value, and in messages that are not our own', () => {
  const inside = { 'HA moves 2 HA guests (photos, backup) first': ['HA moves {0} first', ['2 HA guests (photos, backup)']], 'Uses 1 disk (big)': ['Uses {0}', ['1 disk (big)']] } as typeof made;
  const says = (t: string) => show(bitsOf(t, all, '', '', (x) => (inside[x] ? pieces(...inside[x]) : null)));
  expect(says('HA moves 2 HA guests (photos, backup) first')).toBe('HA moves 2 HA guests ([qemu/2] [qemu/1]) first');
  expect(says('Uses 1 disk (big)')).toBe('Uses 1 disk (big)');
  expect(cutNames('1/3 mons down, quorum pve1,pve2', ['pve1', 'pve2'])).toEqual(['1/3 mons down, quorum ', { value: 'pve1' }, ',', { value: 'pve2' }]);
  // whole names only, the longest first
  expect(cutNames('No mapping for node pve10, pve1-b or a.b', ['pve1', 'pve1-b', 'a.b'])).toEqual(['No mapping for node pve10, ', { value: 'pve1-b' }, ' or ', { value: 'a.b' }]);
  expect(cutNames('axb', ['a.b'])).toEqual(['axb']);
});
