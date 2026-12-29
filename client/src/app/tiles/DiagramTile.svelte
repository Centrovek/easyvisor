<script lang="ts">
  // Boxes joined by lines, left to right: what is on the left of a row leads
  // to what is on its right (ports to a bridge, a zone to its networks).
  import Tile from './Tile.svelte';
  import CellView from './CellView.svelte';
  import RowActs from '../RowActs.svelte';
  import Buttons from './Buttons.svelte';
  import type { Act, Btn, Cell, Empty, Frame } from './types';
  export type Box = { name: Cell; sub?: Cell; note?: Cell; faded?: boolean; acts?: Act | null; key?: string };
  type Link = { key?: string; from: Box[]; to: Box[]; /** in place of `to` when it is empty */ none?: Cell; /** drawn without a line */ apart?: boolean; button?: Btn; /** a line under the row */ foot?: Cell };
  let { links, heads, empty = { title: 'Nothing here' }, ...frame }: Frame & { links: Link[] | null; heads?: [string, string]; empty?: Empty } = $props();
</script>

{#snippet box(b: Box)}<div class="bx" class:faded={b.faded}><div class="nm"><CellView c={b.name} />{#if b.sub}<small><CellView c={b.sub} /></small>{/if}</div>{#if b.note}<span class="nt"><CellView c={b.note} /></span>{/if}{#if b.acts}<RowActs {...b.acts} />{/if}</div>{/snippet}

<Tile {...frame} loading={links === null} empty={links && !links.length ? empty : null} kind="diagram">
  {#if heads}<div class="lk hd"><span>{heads[0]}</span><span></span><span>{heads[1]}</span></div>{/if}
  {#each links ?? [] as l, i (l.key ?? i)}<div class="lk">
    <div class="side" class:many={l.from.length > 1}>{#each l.from as b, j (b.key ?? j)}{@render box(b)}{/each}</div>
    <div class="line" class:apart={l.apart || (!l.to.length && !l.none)} aria-hidden="true"></div>
    <div class="side right" class:many={l.to.length > 1}>{#each l.to as b, j (b.key ?? j)}{@render box(b)}{:else}{#if l.none}<div class="no"><CellView c={l.none} /></div>{/if}{/each}{#if l.button}<div><Buttons small list={[l.button]} /></div>{/if}</div>
    {#if l.foot}<div class="ft"><CellView c={l.foot} /></div>{/if}
  </div>{/each}
</Tile>

<style>
  .lk { display: grid; grid-template-columns: minmax(0, 1fr) 40px minmax(0, 1.6fr); align-items: center; }
  .lk + .lk { margin-top: 10px; }
  .hd { font-size: var(--fs-sm); color: var(--mute); }
  .side { display: grid; gap: 8px; }
  .line { height: 2px; background: var(--acc); }
  .line.apart { background: none; }
  /* several boxes on one side share a bracket that the line meets */
  .many { position: relative; }
  .right.many { border-left: 2px solid var(--acc); padding-left: 10px; }
  .side.many:not(.right) { border-right: 2px solid var(--acc); padding-right: 10px; }
  .bx { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; background: var(--panel2); border: 1px solid var(--line); border-radius: var(--cell-r); padding: 8px 12px; min-width: 0; }
  .faded { opacity: .55; }
  .nm { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .nm small { display: block; color: var(--mute); font-size: var(--fs-sm); }
  .nt { color: var(--acc); font-size: var(--fs-sm); }
  .no, .ft { color: var(--mute); }
  .ft { grid-column: 1 / -1; margin-top: 6px; font-size: var(--fs-sm); }
  @media (max-width: 700px) { .lk { grid-template-columns: minmax(0, 1fr); gap: 6px; } .line { width: 2px; height: 14px; margin-left: 20px; } .hd { display: none; } }
</style>
