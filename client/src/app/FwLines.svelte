<script lang="ts">
  // The firewall as a list, much as iptables prints it: a line per rule, where
  // traffic comes from on the left, the host in the middle, where it goes on
  // the right, coloured by what the rule does.
  import type { Snippet } from 'svelte';
  import { CustomTile, type Act, type Cell, type Empty, type Frame } from './tiles';
  import { shortTags } from '../lib/tags.svelte';
  import CellView from './tiles/CellView.svelte';
  import RowActs from './RowActs.svelte';
  import { lock } from '../lib/rights.svelte';
  import { oneList, type Dir, type Lane } from '../lib/fwpicture';
  import { lineOf, type Line } from '../lib/fwlines';

  let { lanes, host, state: st = 'on', acts, edit, no = '', empty = null, actions, ...frame }: Frame & {
    lanes: Record<Dir, Lane[]> | null; /** shown in the middle of every line */ host: Cell; /** 'off': not applied now, so without colours */ state?: 'on' | 'off';
    acts: (list: Lane[], l: Lane) => Act | null; /** undefined for a line that can't be edited here */ edit: (l: Lane) => (() => void) | undefined; no?: string; empty?: Empty | null; actions?: Snippet;
  } = $props();

  const all = $derived(lanes ? oneList(lanes) : []);
  const lines = $derived(all.map(lineOf));
  let q = $state('');
  // Past this many the search box shows.
  const MANY = 10;
  const DEFAULTS: Record<Dir, string> = { in: 'Default, incoming', out: 'Default, outgoing', forward: 'Default, passing through' };
  const nameOf = (x: Line): string => x.name || (x.lane.builtin ? 'Management network' : x.lane.rest ? DEFAULTS[x.lane.dir] : x.lane.allow === null ? `Security group ${x.lane.group}` : x.service || `Rule ${x.lane.rule?.pos}`);
  const flagsOf = (x: Line): string[] => {
    const l = x.lane;
    return [l.off ? 'turned off' : l.never ? 'no effect' : '', x.iface, l.group && l.allow !== null ? `group ${l.group}` : '', l.allow === null ? l.what : '', x.service && `macro ${x.service}`,
      ...x.icmp.map((t) => `ICMP ${t}`), x.log && `log ${x.log}`, l.cluster ? "cluster's rule" : '', l.rest ? 'no rule matches' : '', l.builtin ? 'always allowed' : ''].filter((t): t is string => !!t);
  };
  const words = (x: Line) => [nameOf(x), x.action, ...x.sources, ...x.srcPorts, ...x.hostIn, x.hostAddr, ...x.protos, ...x.hostOut, ...x.dests, ...x.dstPorts, ...flagsOf(x)].join(' ').toLowerCase();
  const shown = $derived(q.trim() ? lines.filter((x) => q.trim().toLowerCase().split(/\s+/).every((w) => words(x).includes(w))) : lines);
  const COLS = [{ label: 'Rule name' }, { label: 'Source(s)' }, { label: 'Src port/service' }, { label: 'Host dest port/service' }, { label: 'Hostname/CID' }, { label: 'Protocol' }, { label: 'Host src port/service' }, { label: 'Destination' }, { label: 'Dest port/service' }, { label: 'Special flags or module' }];
  // the box in the middle is narrow
  shortTags();
</script>

{#snippet cell(i: number, l: string[], cls = '')}<td class={[cls, !l.length && 'nil']} data-l={COLS[i].label}>{#each l as t, j (j)}<div>{#if t === '*'}<span class="any">any</span>{:else}{t}{/if}</div>{/each}</td>{/snippet}

<!-- custom: a table with the host as a band down its middle, whose lines are coloured by what the rule does -->
<CustomTile {...frame} loading={!lanes} empty={lanes && !lines.length ? empty : null} {actions}>
  {#if st === 'off'}<p class="say">Not in force now, so nothing here is applied.</p>{/if}
  {#if lines.length > MANY}<input class="q" type="search" placeholder="Search…" aria-label="Search" bind:value={q} />{/if}
  <div class="fit"><table class:off={st === 'off'}>
    <thead><tr class="grp"><th></th><th colspan="2">Coming from</th><th colspan="4" class="h hl hr">This host</th><th colspan="2">Going to</th><th></th></tr>
      <tr>{#each COLS as c, i (c.label)}<th class:h={i > 2 && i < 7} class:hl={i === 3} class:hr={i === 6}>{c.label}</th>{/each}</tr></thead>
    <tbody>{#each shown as x (x.lane.key)}{@const go = edit(x.lane)}{@const a = acts(all, x.lane)}<tr class={['ln-' + x.tone, go && 'can', 'd-' + x.lane.dir, (x.lane.rest || x.lane.builtin) && 'std']}>
      <td class="n" data-l={COLS[0].label}>{#if go}<button class="go" {...lock(no, false, 'Edit')} onclick={go}>{nameOf(x)}</button>{:else}{nameOf(x)}{/if}{#if x.action}<span class="act">{x.action}</span>{/if}</td>
      {@render cell(1, x.sources, 's')}{@render cell(2, x.srcPorts, 'sp')}
      {@render cell(3, x.hostIn, 'h hl hi')}<td class="h hn" data-l={COLS[4].label}><CellView c={host} />{#if x.hostAddr}<small>{x.hostAddr}</small>{/if}</td>{@render cell(5, x.protos, 'h pr')}{@render cell(6, x.hostOut, 'h hr ho')}
      {@render cell(7, x.dests, 'd')}{@render cell(8, x.dstPorts, 'dp')}
      <td class="f" class:nil={!flagsOf(x).length && !a} data-l={COLS[9].label}>{flagsOf(x).join(', ')}{#if a}<span class="btns"><RowActs {...a} /></span>{/if}</td>
    </tr>{:else}<tr><td colspan="10" class="any">Nothing matches.</td></tr>{/each}</tbody>
  </table></div>
</CustomTile>

<style>
  .say { margin: 0 0 10px; color: var(--mute); }
  .q { display: block; margin: 0 0 10px auto; min-width: 0; max-width: 100%; height: 28px; background: var(--panel2); border: 1px solid var(--line); color: var(--text); border-radius: var(--r-sm); padding: 0 8px; font: inherit; }
  .fit { container-type: inline-size; overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-family: var(--font-mono); font-size: var(--fs-sm); }
  th { font-family: var(--font); font-weight: 500; font-size: var(--fs-sm); color: var(--mute); text-align: left; vertical-align: bottom; padding: 4px 8px; border-bottom: 1px solid var(--line); }
  .grp th { text-align: center; border-bottom: 0; color: var(--text); }
  td { padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: top; overflow-wrap: break-word; }
  /* the host: a band down the middle */
  .hl { border-left: 2px solid var(--acc); }
  .hr { border-right: 2px solid var(--acc); }
  .grp .h { border-top: 2px solid var(--acc); }
  tbody tr:last-child .h { border-bottom: 2px solid var(--acc); }
  .hn { text-align: center; }
  .hn small { display: block; color: var(--mute); }
  tbody tr { position: relative; --c: transparent; background: color-mix(in srgb, var(--c) 15%, transparent); }
  tbody .h { background: color-mix(in srgb, var(--c) 12%, transparent); }
  .ln-ok { --c: var(--ok); } .ln-bad { --c: var(--bad); } .ln-warn { --c: var(--warn); }
  .n { box-shadow: inset 4px 0 var(--c); padding-left: 12px; font-family: var(--font); }
  .can:hover { background: color-mix(in srgb, var(--c) 24%, var(--row-hover)); }
  .ln-none td, .off td, .any { color: var(--mute); }
  .ln-none .n { --c: var(--line); }
  .off tbody tr { background: none; }
  .off tbody .h { background: none; }
  .std .n { font-style: italic; }
  .act { display: block; font: var(--fs-sm) var(--font-mono); color: color-mix(in srgb, var(--c) 75%, var(--text)); }
  .ln-none .act { color: var(--mute); }
  .go { background: none; border: 0; padding: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .go:disabled { cursor: default; }
  .go::after { content: ''; position: absolute; inset: 0; }
  .f { font-family: var(--font); min-width: 130px; }
  .btns { position: relative; z-index: 1; display: block; }
  .btns :global(.racts) { margin: 0; }
  @media (hover: hover) {
    /* over the end of the line, so that lines stay low */
    .btns { position: absolute; right: 4px; top: 4px; background: var(--panel2); border: 1px solid var(--line); border-radius: var(--r-sm); opacity: 0; }
    tr:hover .btns, tr:focus-within .btns { opacity: 1; }
  }
  /* Narrow: each rule is a block that keeps source, host and destination side by side. */
  @container (max-width: 760px) {
    table, tbody { display: block; }
    thead { display: none; }
    tbody tr { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); grid-template-areas: 'n n n' 's hn d' 'sp hi dp' '. pr .' 'f f f'; border: 1px solid var(--line); border-radius: var(--cell-r); margin-bottom: 8px; box-shadow: inset 4px 0 var(--c); padding-left: 4px; }
    tbody tr.d-out { grid-template-areas: 'n n n' 's hn d' 'sp pr dp' '. ho .' 'f f f'; }
    td, tbody tr:last-child .h { border: 0; overflow-wrap: anywhere; padding: 4px 6px; }
    td::before { content: attr(data-l); display: block; font: 11px var(--font); color: var(--mute); }
    .n::before, .hn::before, .f::before { content: none; }
    .nil { display: none; }
    .n { grid-area: n; box-shadow: none; display: flex; gap: 8px; align-items: baseline; justify-content: space-between; }
    .s { grid-area: s; } .sp { grid-area: sp; } .d { grid-area: d; } .dp { grid-area: dp; } .f { grid-area: f; }
    .hn { grid-area: hn; } .hi { grid-area: hi; } .pr { grid-area: pr; } .ho { grid-area: ho; }
    tbody .h, tbody tr:last-child .h { border-left: 2px solid var(--acc); border-right: 2px solid var(--acc); text-align: center; }
    .btns { position: relative; right: auto; top: auto; display: inline-block; margin-left: 6px; }
  }
</style>
