<script lang="ts">
  // A grid of states, row by column. `before` puts plain columns between the
  // row's name and the grid.
  import Obj from '../Obj.svelte';
  import Tile from './Tile.svelte';
  import CellView from './CellView.svelte';
  import { untrack } from 'svelte';
  import { route } from '../router.svelte';
  import { pageOf } from './choices';
  import { Fit } from './widths.svelte';
  import type { Cell, Empty, Frame } from './types';
  type State = { text: string; state: 'ok' | 'warn' | 'no' | 'mute' | 'self'; title?: string };
  let { rows, cols, cell, name, before = [], summary = '', nodes = false, colNodes = nodes, empty = { title: 'Nothing here' }, ...frame }: Frame & {
    rows: string[] | null; cols: string[]; cell: (r: string, c: string) => State; /** a row's name, when it isn't the row itself */ name?: (r: string) => Cell;
    before?: { label: string; get: (r: string) => Cell }[]; /** rows and columns are nodes */ nodes?: boolean; /** only the columns are */ colNodes?: boolean; summary?: string; empty?: Empty;
  } = $props();
  const fit = new Fit();
  let grid = $state<HTMLElement>();
  $effect.pre(() => { const id = `${pageOf(route.path)}|${JSON.stringify(frame.title ?? '')}`; untrack(() => fit.start(id, 0)); });
  $effect(() => { if (rows?.length && grid) untrack(() => fit.measure(grid)); });
  const need = $derived(fit.w && fit.w + 30);
</script>

<Tile {...frame} {summary} loading={rows === null} empty={rows && !rows.length ? empty : null} kind="matrix" {need}>
  <div class="scroll"><table bind:this={grid}><thead><tr><th></th>{#each before as b (b.label)}<th class="l">{b.label}</th>{/each}{#each cols as c (c)}<th>{#if colNodes}<Obj node={c} />{:else}{c}{/if}</th>{/each}</tr></thead>
    <tbody>{#each rows ?? [] as r (r)}<tr><th class="l" scope="row">{#if name}<CellView c={name(r)} />{:else if nodes}<Obj node={r} />{:else}{r}{/if}</th>{#each before as b (b.label)}<td class="p">{#if b.get(r) == null}—{:else}<CellView c={b.get(r)} />{/if}</td>{/each}{#each cols as c (c)}{@const x = cell(r, c)}<td class="c {x.state}" title={x.title}>{x.text}</td>{/each}</tr>{/each}</tbody></table></div>
</Tile>

<style>
  .scroll { overflow-x: auto; }
  table { border-collapse: separate; border-spacing: 4px; width: 100%; }
  th, td { padding: 8px 6px; border: 0; text-align: center; font-size: var(--fs-sm); font-weight: 400; }
  th { color: var(--mute); }
  tbody th { color: var(--text); }
  .l, .p { text-align: left; }
  .c { background: var(--panel2); border-radius: var(--cell-r); }
  .c.ok { background: var(--run-bg); color: var(--run-fg); }
  .c.warn { background: color-mix(in srgb, var(--warn) 22%, transparent); color: var(--warn-text); }
  .c.no { background: color-mix(in srgb, var(--bad) 25%, transparent); color: var(--bad-text); }
  .c.mute { color: var(--mute); font-size: 11px; }
  .c.self { background: none; color: var(--mute); }
</style>
