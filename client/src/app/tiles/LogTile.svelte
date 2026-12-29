<script lang="ts">
  // Lines of plain text, newest first: search, a choice of time, errors in
  // red (or only those), pages, and older lines on request.
  import Tile from './Tile.svelte';
  import Pager from '../Pager.svelte';
  import Buttons from './Buttons.svelte';
  import { Slot } from './heights.svelte';
  import { looksBad } from './cell';
  import { readChoice, saveChoice, type Choice } from './choices';
  import { route } from '../router.svelte';
  import type { Snippet } from 'svelte';
  import type { Empty, Frame } from './types';
  let { lines, ranges = [], range = $bindable(0), errors = false, isBad = looksBad, older, reading = false, bar, empty = { title: 'Nothing logged' }, title = '', ...frame }: Frame & {
    /** Newest first. */ lines: { n: number | string; t: string }[] | null;
    /** [value, name] of each time to choose from. */ ranges?: [number, string][]; range?: number;
    /** Offers "Errors only". */ errors?: boolean; isBad?: (line: string) => boolean;
    /** Fetches older lines; not set when there are none. */ older?: () => void; reading?: boolean;
    /** more filters */ bar?: Snippet; empty?: Empty;
  } = $props();
  const slot = new Slot();
  let q = $state(''), only = $state(false), page = $state(0);
  let el = $state<HTMLElement>();
  let mine = $state<Choice>({});
  const name = $derived(typeof title === 'string' && title ? title : 'log');
  $effect.pre(() => { mine = readChoice(route.path, name); });
  const pin = (n: number) => { mine = { ...mine, pin: n || undefined }; saveChoice(route.path, name, mine); };
  const shown = $derived((lines ?? []).filter((l) => (!only || isBad(l.t)) && (!q || l.t.toLowerCase().includes(q.trim().toLowerCase()))));
  const PER = $derived(Math.max(1, slot.n));
  const pages = $derived(Math.max(1, Math.ceil(shown.length / PER)));
  $effect(() => { void q; void only; void range; page = 0; });
  $effect(() => { if (page > pages - 1) page = pages - 1; });
</script>

<Tile {...frame} {title} loading={lines === null} kind="log" {slot} rows={{ want: shown.length, pinned: mine.pin, el: () => el }}>
  <div class="tools">
    {#if ranges.length}<select bind:value={range} aria-label="How far back">{#each ranges as [v, l] (v)}<option value={v}>{l}</option>{/each}</select>{/if}
    {#if errors}<button class="fchip" class:on={only} aria-pressed={only} onclick={() => (only = !only)}>Errors only</button>{/if}
    {@render bar?.()}
    <input type="search" placeholder="Search…" aria-label="Search" bind:value={q} />
  </div>
  <div bind:this={el} data-rows="list" class="lines">{#each shown.slice(page * PER, page * PER + PER) as l (l.n)}<div class="l" class:bad={isBad(l.t)} data-row>{l.t}</div>{:else}<div class="none"><b>{lines?.length ? 'Nothing matches.' : empty.title}</b>{#if !lines?.length && empty.text}<p>{empty.text}</p>{/if}</div>{/each}</div>
  {#if pages > 1 || mine.pin}<Pager bind:page {pages} total={shown.length} per={PER} clears onPer={pin} />{/if}
  {#if older}<div class="old"><Buttons small list={[{ label: reading ? 'Loading…' : 'Load older lines', off: reading, run: older }]} /></div>{/if}
</Tile>

<style>
  .tools { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin-bottom: 8px; }
  .tools input, select { height: 28px; background: var(--panel2); border: 1px solid var(--line); color: var(--text); border-radius: var(--r-sm); padding: 0 8px; font: inherit; font-size: var(--fs-sm); }
  .tools > input { margin-left: auto; }
  .fchip { background: var(--panel2); border: 1px solid var(--line); color: var(--mute); border-radius: var(--r-pill); padding: 3px 10px; font: inherit; font-size: var(--fs-sm); cursor: pointer; }
  .fchip.on { background: var(--acc); border-color: var(--acc); color: var(--on-acc); }
  .l { font: var(--fs-sm)/1.5 var(--font-mono); padding: 5px 8px; border-top: 1px solid var(--row-line); white-space: pre-wrap; overflow-wrap: anywhere; }
  .l.bad { color: var(--bad-text); }
  .none { text-align: center; color: var(--mute); padding: 14px 10px; }
  .none p { margin: 6px 0 0; }
  .lines + :global(.pager) { margin-top: 8px; }
  .old { margin-top: 10px; }
</style>
