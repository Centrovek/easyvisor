<script lang="ts">
  // A row of big numbers.
  import Tile from './Tile.svelte';
  import CellView from './CellView.svelte';
  import type { Cell, Dot, Frame } from './types';
  type Stat = { label: string; val: Cell; dot?: Dot | null; sub?: Cell };
  let { items, ...frame }: Frame & { items: (Stat | false | null | undefined | '')[] | null } = $props();
</script>

<Tile {...frame} loading={items === null} kind="stats">
  <div class="st">{#each (items ?? []).filter((x): x is Stat => !!x) as s (s.label)}<div><small>{s.label}</small><b>{#if s.dot != null}<span class="dot {s.dot}"></span>{/if}<CellView c={s.val} /></b>{#if s.sub}<small><CellView c={s.sub} /></small>{/if}</div>{/each}</div>
</Tile>

<style>
  .st { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
  .st div { background: var(--panel2); border-radius: var(--cell-r); padding: 10px 12px; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  small { color: var(--mute); font-size: var(--fs-sm); }
  b { font-size: 20px; font-weight: 600; overflow-wrap: anywhere; }
  /* On a phone about three beside each other, wider only where the words need it. */
  :global(.ev-root.phone) .st { display: flex; flex-wrap: wrap; gap: 6px; }
  :global(.ev-root.phone) .st div { flex: 1 1 28%; min-width: min-content; max-width: 100%; box-sizing: border-box; padding: 6px 10px; gap: 0; }
  :global(.ev-root.phone) .st b { font-size: 16px; white-space: nowrap; overflow-wrap: normal; }
</style>
