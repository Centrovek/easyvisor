<script lang="ts">
  // Edits that are saved but not in use yet: as now and after, as a list of
  // what is new or goes away, or as added and removed lines. The buttons apply
  // or discard them.
  import Tile from './Tile.svelte';
  import CellView from './CellView.svelte';
  import DiffText from './DiffText.svelte';
  import Buttons from './Buttons.svelte';
  import type { Snippet } from 'svelte';
  import type { Btn, Cell, Frame } from './types';
  type Change = { name: Cell; key?: string; state?: 'new' | 'changed' | 'deleted'; now?: Cell; after?: Cell; button?: Btn };
  let { items = [], diffs = [], heads, buttons = [], left, title, ...frame }: Frame & {
    items?: Change[]; diffs?: { title?: string; text: string }[]; /** the column titles, when there is a now and after */ heads?: [string, string, string];
    /** Beside the buttons, such as a preview. */ left?: Snippet;
  } = $props();
  const STATE: Record<string, string> = { new: 'New', changed: 'Changed', deleted: 'Goes away' };
  const both = $derived(items.some((x) => x.now !== undefined || x.after !== undefined));
</script>

<Tile {...frame} title={title ?? 'Changes waiting to be applied'} kind="changes">
  {#if both}<div class="scroll"><table><thead><tr>{#each heads ?? ['Setting', 'Now', 'After'] as h (h)}<th>{h}</th>{/each}<th></th></tr></thead>
    <tbody>{#each items as x, i (x.key ?? i)}<tr><td><CellView c={x.name} /></td><td class="v"><CellView c={x.now} /></td><td class="v nx"><CellView c={x.after} /></td><td class="r">{#if x.button}<Buttons small list={[x.button]} />{/if}</td></tr>{/each}</tbody></table></div>
  {:else}{#each items as x, i (x.key ?? i)}<div class="c"><span><CellView c={x.name} /></span><span>{#if x.state}<span class="dot {x.state === 'deleted' ? 'b' : 'w'}"></span>{STATE[x.state]}{/if}{#if x.button}{' '}<Buttons small list={[x.button]} />{/if}</span></div>{/each}{/if}
  {#each diffs as d, i (i)}{#if d.title}<h4>{d.title}</h4>{/if}{#if d.text.trim()}<DiffText text={d.text} />{:else}<div class="none">No changes.</div>{/if}{/each}
  {#if left || buttons.some(Boolean)}<div class="bt">{#if left}<span class="left">{@render left()}</span>{/if}<Buttons list={buttons} /></div>{/if}
</Tile>

<style>
  .scroll { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; color: var(--mute); font-weight: 500; font-size: var(--fs-sm); padding: 4px 8px; border: 0; }
  td { padding: var(--row-pad) 8px; border: 0; border-top: 1px solid var(--row-line); }
  .v { overflow-wrap: anywhere; white-space: pre-wrap; }
  .nx { color: var(--warn-text); }
  .r { text-align: right; white-space: nowrap; }
  .c { display: flex; justify-content: space-between; gap: 10px; padding: var(--row-pad) 0; }
  .c + .c { border-top: 1px solid var(--row-line); }
  h4 { margin: 12px 0 4px; font-size: var(--fs-sm); }
  .none { color: var(--mute); }
  .bt { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 8px; margin-top: 12px; }
  .left { display: flex; align-items: center; gap: 6px; margin-right: auto; }
</style>
