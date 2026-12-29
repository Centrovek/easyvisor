<script lang="ts">
  // Columns of chips, one column per lane (usually a node).
  import Obj from '../Obj.svelte';
  import Tile from './Tile.svelte';
  import CellView from './CellView.svelte';
  import Bar from './Bar.svelte';
  import { tagsHere } from '../../lib/tags.svelte';
  import RowActs from '../RowActs.svelte';
  import type { Act, BarOf, Btn, Cell, Dot, Empty, Frame, ObjRef } from './types';
  import Buttons from './Buttons.svelte';
  type Chip = { label: string; obj?: ObjRef; dot?: Dot | null; tag?: 'VM' | 'CT'; state?: '' | 'stopped' | 'moving' | 'plain'; note?: Cell; bar?: BarOf; onClick?: () => void; acts?: Act; title?: string };
  type Lane = { name: string; obj?: ObjRef; dot?: Dot; note?: string; chips: Chip[]; none?: string; buttons?: Btn[] };
  // the lane is the node the guests are on
  tagsHere({ beside: () => ['node'] });
  let { lanes, summary = '', empty = { title: 'Nothing here' }, ...frame }: Frame & { lanes: Lane[] | null; summary?: string; empty?: Empty } = $props();
</script>

{#snippet inner(c: Chip)}{#if c.tag && !c.obj}<i class="tt {c.tag === 'VM' ? 'vm' : 'ct'}">{c.tag}</i>{/if}{#if c.dot != null}<span class="dot {c.dot}"></span>{/if}{#if c.obj}<Obj {...c.obj} label={c.label} bare />{:else}{c.label}{/if}{#if c.note}{' '}<small class="cn"><CellView c={c.note} /></small>{/if}{#if c.bar}<Bar b={c.bar} />{/if}{/snippet}

<Tile {...frame} {summary} loading={lanes === null} empty={lanes && !lanes.length ? empty : null} kind="lanes">
  <div class="t-lanes">
    {#each lanes ?? [] as l (l.name)}
      <div class="t-lane"><div class="t-lh">{#if l.obj}<Obj {...l.obj} label={l.name} />{:else}{#if l.dot != null}<span class="dot {l.dot}"></span>{/if}{l.name}{/if}{#if l.note}<small>{l.note}</small>{/if}</div>
        {#each l.chips as c, i (c.label + i)}<div class="chip2 {c.state ?? ''}" class:tag={c.obj} class:tall={c.bar} title={c.title}>{#if c.onClick}<button onclick={c.onClick}>{@render inner(c)}</button>{:else}<span>{@render inner(c)}</span>{/if}{#if c.acts}<RowActs label={c.label} {...c.acts} />{/if}</div>{:else}<small class="none">{l.none ?? 'none'}</small>{/each}
        {#if l.buttons?.length}<div class="lb"><Buttons small list={l.buttons} /></div>{/if}
      </div>
    {/each}
  </div>
</Tile>

<style>
  .t-lanes { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; }
  .t-lane { background: var(--panel2); border-radius: var(--cell-r); padding: 8px; display: flex; flex-direction: column; gap: 5px; min-width: 0; }
  .t-lh { font-weight: 600; font-size: var(--fs-sm); display: flex; align-items: center; gap: 4px; margin-bottom: 2px; }
  .t-lh small { margin-left: auto; color: var(--mute); font-weight: 400; }
  .chip2 { display: flex; align-items: center; background: var(--run-bg); color: var(--run-fg); border-radius: var(--r-pill); padding: 4px 10px; font-size: var(--fs-sm); min-width: 0; }
  .chip2 > button, .chip2 > span:first-child { flex: 1; min-width: 0; text-align: left; background: none; border: 0; padding: 0; color: inherit; font: inherit; overflow: hidden; text-overflow: ellipsis; }
  .chip2 > button { cursor: pointer; }
  .chip2.tall { border-radius: var(--cell-r); }
  .chip2.tag { border-radius: var(--tag-r); }
  .chip2.stopped { background: var(--stop-bg); color: var(--stop-fg); }
  .chip2.moving { background: var(--move-bg); color: var(--move-fg); }
  .chip2.plain { background: var(--panel); color: var(--text); }
  .cn { opacity: .75; }
  .tt { font-style: normal; font-size: 10px; font-weight: 600; padding: 1px 5px; border-radius: var(--r-pill); margin-right: 6px; }
  .tt.vm { background: var(--vm-bg); color: var(--vm-fg); }
  .tt.ct { background: var(--ct-bg); color: var(--ct-fg); }
  .none { color: var(--mute); }
  .lb { margin-top: auto; }
</style>
