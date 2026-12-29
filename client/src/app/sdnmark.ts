// A mark on an SDN object that has a change waiting to be applied.
import { stateOf } from '../lib/sdn';
import type { Part } from './tiles';
const T: Record<string, string> = { new: 'not applied yet', changed: 'change waiting', deleted: 'goes away' };
export function waits(x: unknown): Part | false {
  const s = stateOf(x);
  return !!s && { chip: T[s], title: 'Takes effect when the waiting SDN changes are applied' };
}
