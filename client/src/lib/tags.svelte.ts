// What the tag of a node or guest says besides its dot and its name. The theme
// decides (tokens `tag-guest` and `tag-node`); a list leaves out what already
// has a column of its own. Drawn by app/Obj.svelte.
import { getContext, setContext } from 'svelte';
import type { Res } from './cluster.svelte';
import { tokenNow } from './theme.svelte';

export const GUEST_SAYS = ['icon', 'type', 'id', 'node', 'cpu', 'tags'] as const;
export const NODE_SAYS = ['icon', 'count', 'cpu', 'mem'] as const;
export type Says = (typeof GUEST_SAYS)[number] | (typeof NODE_SAYS)[number];

/** The words of a token, in the standard order; unknown ones are left out. */
export const saysOf = (value: string, node: boolean): Says[] => { const l = value.split(/[\s,]+/); return (node ? NODE_SAYS : GUEST_SAYS).filter((x) => l.includes(x)); };
export const saysText = (l: Says[]) => l.join(' ') || 'none';

/** What a column of a list says about the row's node or guest. `nodeCpu` is a node's own CPU. */
export type Beside = 'type' | 'id' | 'node' | 'cpu' | 'tags' | 'count' | 'nodeCpu' | 'mem';
type Around = { /** already beside the name */ beside?: () => (Beside | undefined | false)[]; /** instead of the theme in use, for a preview */ tokens?: () => Record<string, string>; /** instead of the cluster, for examples */ among?: Res[] };
const KEY = Symbol('tags');
export const tagsHere = (a: Around) => { const above = getContext<Around | undefined>(KEY); setContext(KEY, { ...above, ...a }); };

/** Where there is little room, a tag keeps to its name and kind. */
export const shortTags = () => tagsHere({ beside: () => ['id', 'node', 'cpu', 'tags', 'count', 'nodeCpu', 'mem'] });

/** For a tag: what it says here. `node` is whether it names a node. */
export function useTag() {
  const a = getContext<Around | undefined>(KEY);
  return {
    among: a?.among,
    says: (node: boolean) => {
      const k = node ? 'tag-node' : 'tag-guest', by = a?.beside?.() ?? [];
      return saysOf(a?.tokens?.()[k] ?? tokenNow(k), node).filter((x) => !by.includes(node && x === 'cpu' ? 'nodeCpu' : (x as Beside)));
    },
  };
}
