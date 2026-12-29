<script lang="ts" generics="R">
  // Rows with columns: search, filters, sorting, pages, small buttons, rows
  // that link, open, move or stand under headings. The workhorse tile; every
  // list can also show as cards, made from the same columns.
  import Tile from './Tile.svelte';
  import CellView from './CellView.svelte';
  import Buttons from './Buttons.svelte';
  import Icon from './Icon.svelte';
  import Obj from '../Obj.svelte';
  import Pager from '../Pager.svelte';
  import RowActs from '../RowActs.svelte';
  import { statusOf, findObj } from '../../lib/status';
  import { vp } from '../../lib/fit.svelte';
  import { route, go } from '../router.svelte';
  import { Slot, theHeights } from './heights.svelte';
  import { cellText, compare, fillPath, filterCounts, isBlank, keyOf, showSearch, tickRange } from './cell';
  import { pageOf, readChoice, saveChoice, type Choice } from './choices';
  import { tagsHere } from '../../lib/tags.svelte';
  import { advanced } from '../../lib/advanced.svelte';
  import { CARD, cardsFit, guess, perLine } from './widths';
  import { untrack, type Snippet } from 'svelte';
  import type { Act, Btn, Cell, Col, Empty, Filter, Frame, Many, ObjRef, Part } from './types';
  import { runMany } from '../../lib/batch.svelte';

  let { rows, cols, key = keyOf, search, filters = [], onRow, link, acts, empty = { title: 'Nothing here' }, summary, view: start = 'auto', pick = true, id, sort: first = [0, 1], fixed = false, move, moveNo = '', open, openLabel, group, indent, off, min, actions, many, delMany = true, title = '', buttons = [], ...frame }: Frame & {
    rows: R[] | null; cols: (Col<R> | false | null | undefined | '')[]; key?: (r: R) => string;
    /** From how many items the search box shows; not set = once the list runs past a page, 0 = never. */ search?: number;
    filters?: Filter<R>[];
    /** What a click on a row does: something, or a page such as 'node/{node}'. */ onRow?: ((r: R) => void) | string; /** the page a row opens, when a pattern can't say it */ link?: (r: R) => string | undefined;
    acts?: (r: R) => Act | null | undefined | false;
    empty?: Empty; summary?: string; view?: 'list' | 'cards' | 'auto'; /** false hides the list / cards switch */ pick?: boolean;
    /** Rarely needed: choices are kept under the page and the title. */ id?: string;
    /** [column, 1 or -1], or 'given' to keep the order of the rows. */ sort?: [number, 1 | -1] | 'given';
    /** The order means something, so it can't be sorted; `move` adds up and down. */ fixed?: boolean; move?: (r: R, dir: -1 | 1) => void; moveNo?: string;
    /** What shows under a row when it is opened. */ open?: Snippet<[R]>; openLabel?: (r: R) => string;
    /** Rows with the same words here stand under one heading. */ group?: (r: R) => Cell; indent?: (r: R) => number; /** drawn faded */ off?: (r: R) => boolean;
    /** The fewest rows, when the page needs another number than the standard. */ min?: number;
    actions?: Snippet;
    /** What can be done with several ticked rows. Rows with a delete button can be deleted together without this. */ many?: Many<R>[];
    /** false when deleting several can't work row by row, such as rows that are known by their position. */ delMany?: boolean;
  } = $props();

  const nameOf = (o: ObjRef) => { const x = o.r ?? findObj(o); return x ? (x.type === 'node' ? x.node! : `${x.name ?? ''} ${x.vmid}`) : String(o.node ?? o.vmid ?? ''); };
  const words = (c: Cell) => cellText(c, nameOf);
  const C = $derived(cols.filter((c): c is Col<R> => !!c));
  // a tag leaves out what has a column of its own
  tagsHere({ beside: () => C.filter((c) => !c.adv || advanced.on).map((c) => c.says) });
  const T = $derived(C.filter((c) => c.list !== false));
  const pos = (place: string) => C.filter((c, i) => (c.card ?? (i === 0 ? 'head' : i < 3 ? 'sub' : 'body')) === place);

  // ---- what the person chose, kept in the browser
  const store = $derived(id ?? words(title));
  let mine = $state<Choice>({});
  $effect.pre(() => { mine = readChoice(route.path, store); });
  const choose = (c: Choice) => { mine = { ...mine, ...c }; saveChoice(route.path, store, mine); };
  let narrow = $state(false);
  $effect(() => { void vp.h; const m = matchMedia('(max-width: 700px)'); const f = () => (narrow = m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f); });
  const view = $derived(mine.view ?? (start === 'auto' ? (narrow && pick && !fixed && !open ? 'cards' : 'list') : start));

  let q = $state('');
  let page = $state(0);
  let grid = $state<HTMLElement>();
  let opened = $state<Record<string, boolean>>({});
  const slot = new Slot();
  // inside another tile there is no page height to share
  const free = !theHeights();

  // ---- how wide: the table its text, cards the widest card
  let room = $state(0);
  $effect.pre(() => { const id = `${pageOf(route.path)}|${store}|${view}${advanced.on ? '|adv' : ''}`, n = T.length; untrack(() => slot.fit.start(id, view === 'cards' ? CARD.min : guess(n))); });
  $effect(() => { void now; if (rows?.length && grid) untrack(() => slot.fit.measure(grid, view === 'cards')); });
  const card = $derived(Math.max(CARD.min, slot.fit.w));
  /** The share of the line each card takes. */
  const share = (i: number) => {
    let from = 0, to = now.length;
    if (group) { const g = words(group(now[i])); from = now.findIndex((r) => words(group(r)) === g); to = from + now.filter((r) => words(group(r)) === g).length; }
    const n = perLine(to - from, cardsFit(room, card), i - from);
    return `calc((100% - ${(n - 1) * CARD.gap}px) / ${n} - .1px)`;
  };
  // a table with no room even when its words wrap: then long words may break too, rather than scroll sideways
  let across = $state(0);
  let tight = $state(false);
  let loose = 0;
  $effect(() => { const w = across; void now; untrack(() => { if (tight && w > loose + 1) tight = false; else if (!tight && grid && view === 'list' && w && grid.offsetWidth > w + 1) { loose = w; tight = true; } }); });
  /** Cards ask for room for three beside each other. */
  const need = $derived(!rows?.length ? 0 : (view === 'cards' ? Math.min(3, rows.length) * (card + CARD.gap) : slot.fit.w) + 30);

  const counts = $derived(filterCounts(rows ?? [], filters, mine.filter));
  const filter = $derived(filters.find(([l]) => l === mine.filter)?.[1]);
  const sorted = $derived.by((): { c: Col<R>; dir: number } | null => {
    if (fixed) return null;
    const c = T.find((x) => x.label === mine.sort?.[0]);
    if (c) return { c, dir: mine.sort![1] };
    return first === 'given' || !C[first[0]] ? null : { c: C[first[0]], dir: first[1] };
  });
  // a column that changes all the time: the values from when it was picked decide the order
  let still = $state.raw<{ by: string; at: Map<string, string | number> } | null>(null);
  const by = $derived(sorted?.c.once && rows?.length ? `${sorted.c.label} ${sorted.dir}` : '');
  $effect.pre(() => { if (!by) still = null; else if (untrack(() => still?.by) !== by) untrack(() => { still = { by, at: new Map(rows!.map((r) => [key(r), sorted!.c.sort?.(r) ?? words(sorted!.c.get(r))])) }; }); });
  const shown = $derived.by(() => {
    let l = (rows ?? []).filter((r) => !filter || filter(r));
    const s = q.trim().toLowerCase();
    if (s) { const look = C.filter((c, i) => i === 0 || c.search); l = l.filter((r) => look.some((c) => words(c.get(r)).toLowerCase().includes(s))); }
    if (sorted) { const { c, dir } = sorted, v = (r: R) => (c.once && still?.at.get(key(r))) || (c.sort?.(r) ?? words(c.get(r))); l = [...l].sort((a, b) => dir * compare(v(a), v(b))); }
    if (group) { const order = [...new Set((rows ?? []).map((r) => words(group(r))))], at = (r: R) => order.indexOf(words(group(r))); l = [...l].sort((a, b) => at(a) - at(b)); }
    return l;
  });
  const PER = $derived(Math.max(1, free ? mine.pin ?? 10 : slot.n));
  const pages = $derived(Math.max(1, Math.ceil(shown.length / PER)));
  const now = $derived(shown.slice(page * PER, page * PER + PER));
  const box = $derived(showSearch(search, rows?.length ?? 0, PER, !!q));
  $effect(() => { void q; void mine.filter; page = 0; });
  $effect(() => { if (page > pages - 1) page = pages - 1; });

  const sortOn = (c: Col<R>) => choose({ sort: [c.label, sorted?.c === c ? -sorted.dir : 1] });
  const to = (r: R) => link?.(r) ?? (typeof onRow === 'string' ? fillPath(onRow, r) : undefined);
  const clicks = $derived(!!onRow || !!link);
  const press = (r: R) => (e: MouseEvent) => {
    const p = to(r);
    if (p == null) { if (typeof onRow === 'function') onRow(r); return; }
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault(); go(p);
  };

  // ---- ticking several rows
  const DELETE: Many<R> = { label: 'Delete', look: 'bad', fits: (r) => !!(acts?.(r) || null)?.del, no: (r) => { const a = acts?.(r) || null; return a?.noDel ?? a?.no ?? ''; }, run: (r) => (acts?.(r) || null)?.del?.() };
  const can = $derived([...(many ?? []), ...(acts && delMany ? [DELETE] : [])]);
  /** Rows with something to do that this user may do. The others have no box. */
  const tickable = $derived(new Set(can.length ? (rows ?? []).filter((r) => can.some((m) => (!m.fits || m.fits(r)) && !m.no?.(r))).map(key) : []));
  const boxes = $derived(tickable.size > 1);
  let ticked = $state.raw<string[]>([]);
  let last: string | undefined;
  let doing = $state('');
  const clear = () => { ticked = []; last = undefined; };
  $effect(() => { void route.path; void store; untrack(clear); });
  // a row that is gone doesn't come back ticked
  $effect(() => { const t = tickable; untrack(() => { if (ticked.some((k) => !t.has(k))) ticked = ticked.filter((k) => t.has(k)); }); });
  const picked = $derived(boxes && ticked.length ? (rows ?? []).filter((r) => ticked.includes(key(r))) : []);
  const some = $derived(boxes ? shown.map(key).filter((k) => tickable.has(k)) : []);
  /** The ones on the page now: what the box in the heading ticks, so nothing is ticked out of sight. */
  const here = $derived(boxes ? now.map(key).filter((k) => tickable.has(k)) : []);
  const whole = $derived(!!here.length && here.every((k) => ticked.includes(k)));
  /** Ticked, but on another page, or left out by the search or the filter now. */
  const unseen = $derived(picked.length ? ticked.filter((k) => !here.includes(k)).length : 0);
  const tick = (r: R, e: MouseEvent & { currentTarget: HTMLInputElement }) => { const k = key(r); ticked = tickRange(some, ticked, e.shiftKey ? last : undefined, k, e.currentTarget.checked); last = k; };
  async function doAll(m: Many<R>, l: R[]) {
    if (m.run) {
      const left = await runMany(m.label, l.map((r) => ({ key: key(r), name: (acts?.(r) || null)?.label || label(r) || key(r), run: () => m.run!(r) })));
      // what didn't work stays ticked
      if (left) { ticked = ticked.filter((k) => left.includes(k)); last = undefined; }
      return;
    }
    try { if ((await m.all!(l, (text) => (doing = text))) !== false) clear(); } finally { doing = ''; }
  }
  const manyBtns = $derived<Btn[]>(!picked.length ? [] : can.flatMap((m): Btn[] => {
    const l = picked.filter((r) => !m.fits || m.fits(r)), may = l.filter((r) => !m.no?.(r));
    if (!l.length) return [];
    // rows this user may not do are left out, and the button says how many and why
    const no = l.length > may.length ? l.map((r) => m.no?.(r)).find(Boolean) : '';
    return [{ label: may.length && may.length < picked.length ? `${m.label} (${may.length})` : m.label, look: m.look, no: may.length ? '' : no, title: no ? `${l.length - may.length} left out. ${no}` : undefined, run: () => doAll(m, may) }];
  }));
  const wide = $derived(T.length + (acts || move ? 1 : 0) + (boxes ? 1 : 0));
  const actsOf = (r: R): Act | null => {
    const a = acts?.(r) || null;
    if (!move) return a;
    const i = (rows ?? []).indexOf(r), last = (rows ?? []).length - 1;
    return { ...a, extra: [...(i > 0 ? [['↑', 'Move up', () => move(r, -1), moveNo || undefined] as [string, string, () => void, string?]] : []), ...(i < last ? [['↓', 'Move down', () => move(r, 1), moveNo || undefined] as [string, string, () => void, string?]] : []), ...(a?.extra ?? [])] };
  };
  /** The row's name for icons and screen readers, without the ID that `words` adds for searching. */
  const label = (r: R) => cellText(C[0]?.get(r), (o) => { const x = o.r ?? findObj(o); return String((x?.type === 'node' ? x.node : x?.name) ?? o.node ?? o.vmid ?? ''); });
  const heading = (i: number) => (group && (i === 0 || words(group(now[i])) !== words(group(now[i - 1]))) ? group(now[i]) : null);

  // icon letters: the last word of the name (site-web → we), or its first letter and number (node1 → n1)
  const word = (r: R) => { const h = label(r).replace(/(\s+\(?\d+\)?)+$/, ''); const w = h.split(/[-_. ]/).filter(Boolean).pop() || h; const n = w.match(/^(\D)\D*(\d+)$/); return n ? n[1] + n[2] : w; };
  const hue = (n: string) => { let h = 0; for (const c of n) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  /** The picture of a row's first cell, which a card shows large. */
  const pic = (r: R) => { const c = C[0]?.get(r); return [c].flat().map((x) => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Part).icon : undefined)).find((x) => x != null); };
  const sum = $derived(summary ?? (rows?.length ? `${shown.length}${shown.length !== rows.length ? ' of ' + rows.length : ''}` : ''));
</script>

{#snippet head()}{#if doing}<span class="cnt" role="status">{doing}</span>{:else if picked.length}<span class="cnt" role="status">{picked.length} selected{#if unseen}, {unseen} not shown{/if}</span><Buttons small list={[...manyBtns, some.length > 1 && some.some((k) => !ticked.includes(k)) && { label: `All ${some.length}`, run: () => (ticked = [...new Set([...ticked, ...some])]) }, { label: 'Clear', run: clear }]} />{:else}{@render actions?.()}{/if}{#if pick && !picked.length}<span class="vsw" role="group" aria-label="View"><button class:on={view === 'list'} aria-pressed={view === 'list'} onclick={() => choose({ view: 'list' })} title="List">☰</button><button class:on={view === 'cards'} aria-pressed={view === 'cards'} onclick={() => choose({ view: 'cards' })} title="Cards">▦</button></span>{/if}{/snippet}
{#snippet box1(r: R)}{#if tickable.has(key(r))}<input class="pickbox" type="checkbox" checked={ticked.includes(key(r))} disabled={!!doing} onclick={(e) => tick(r, e)} aria-label={`Select ${label(r)}`} />{/if}{/snippet}
{#snippet inner(r: R, c: Col<R>)}{#if c.hang}<span class="hang">{@render cell(r, c)}</span>{:else}{@render cell(r, c)}{/if}{/snippet}
{#snippet cell(r: R, c: Col<R>)}{@const d = c.dot?.(r)}{@const v = c.get(r)}{#if d != null}<span class="dot {d}"></span>{/if}{#if isBlank(v)}—{:else}<CellView c={v} />{/if}{/snippet}
{#snippet name(r: R, c: Col<R>)}{@const p = to(r)}
  {#if p != null}<a class="go" href="#/{p}" onclick={press(r)}>{@render inner(r, c)}</a>
  {:else if clicks}<button class="go" onclick={press(r)}>{@render inner(r, c)}</button>
  {:else if open}<button class="go exp" aria-expanded={!!opened[key(r)]} aria-label={openLabel?.(r)} onclick={() => (opened[key(r)] = !opened[key(r)])}><span aria-hidden="true">{opened[key(r)] ? '▾' : '▸'}</span>&nbsp;{@render inner(r, c)}</button>
  {:else}{@render inner(r, c)}{/if}{/snippet}

<Tile {...frame} {title} buttons={picked.length || doing ? [] : buttons} loading={rows === null} empty={rows && !rows.length ? empty : null} summary={picked.length || doing ? '' : sum} actions={rows?.length ? head : actions} kind="list" {slot} need={rows === null ? slot.fit.w + 30 : need} rows={{ want: shown.length, min, pinned: mine.pin, el: () => grid }}>
  {#if box || counts.length}
    <div class="tools">
      {#if counts.length}<button class="fchip" class:on={!filter} aria-pressed={!filter} onclick={() => choose({ filter: undefined })}>All {rows?.length ?? 0}</button>{/if}
      {#each counts as f (f.label)}<button class="fchip" class:on={mine.filter === f.label} aria-pressed={mine.filter === f.label} onclick={() => choose({ filter: f.label })}>{f.label} {f.n}</button>{/each}
      {#if box}<input type="search" placeholder="Search…" aria-label="Search" bind:value={q} />{/if}
    </div>
  {/if}
  {#if view === 'cards'}
  <div class="t-cards" data-rows="cards" bind:this={grid} bind:clientWidth={room}>
    {#each now as r, i (key(r))}{@const h = heading(i)}{#if h != null}<h4 class="wide"><CellView c={h} /></h4>{/if}
      <div class="t-card" style="flex-basis:{share(i)}" class:link={clicks || open} class:off={off?.(r)} data-row>
        <div class="t-top">{#if boxes}{@render box1(r)}{/if}{#if C[0]?.pic?.(r).length}<Icon src={C[0].pic(r)} name={word(r)} big />{:else if pic(r) != null}<Icon src={pic(r)} name={label(r)} big />{:else}<span class="t-ico" aria-hidden="true" style="background:hsl({hue(word(r))} 45% 32%)">{word(r).slice(0, 2)}</span>{/if}
          <div class="t-name">{#each pos('head') as c (c.label)}<b>{@render name(r, c)}</b>{/each}
            <small>{#each pos('sub').filter((c) => !isBlank(c.get(r))) as c, j (c.label)}<span class:adv={c.adv}>{j ? ' · ' : ''}{@render inner(r, c)}</span>{/each}</small></div>{#each pos('tag') as c (c.label)}<span class="t-tag"><CellView c={c.get(r)} /></span>{/each}</div>
        {#each pos('body').filter((c) => !isBlank(c.get(r))) as c (c.label)}<div class="t-line" class:adv={c.adv}><span>{#if c.node}<Obj node={c.node} />{:else}{c.label}{/if}</span><span>{@render inner(r, c)}</span></div>{/each}
        {#if open && opened[key(r)]}<div class="t-open">{@render open(r)}</div>{/if}
        {#if acts || move}{@const a = actsOf(r)}{#if a}<div class="t-ca"><RowActs label={label(r)} {...a} /></div>{/if}{/if}
      </div>
    {:else}<div class="mute">Nothing matches.</div>{/each}
  </div>
  {:else}
  <div class="scroll" bind:clientWidth={across}><table class:tight bind:this={grid} data-rows="list">
    {#if boxes || T.some((c) => c.label || c.node)}<thead><tr>{#if boxes}<th class="pk"><input class="pickbox" type="checkbox" checked={whole} indeterminate={!whole && here.some((k) => ticked.includes(k))} disabled={!!doing} onchange={(e) => (ticked = e.currentTarget.checked ? [...new Set([...ticked, ...here])] : ticked.filter((k) => !here.includes(k)))} aria-label="Select all" /></th>{/if}{#each T as c, j (`${j} ${c.node ?? c.label}`)}<th class:right={c.right} class:nar={c.hideNarrow} class:adv={c.adv} aria-sort={sorted?.c === c ? (sorted.dir > 0 ? 'ascending' : 'descending') : undefined}>{#if c.node}<Obj node={c.node} />{:else if fixed || !c.label}{c.label}{:else}<button class="srt" onclick={() => sortOn(c)}>{c.label}<span class="ar" aria-hidden="true">{sorted?.c === c ? (sorted.dir > 0 ? '↑' : '↓') : ''}</span></button>{/if}</th>{/each}{#if acts || move}<th><span class="sr">Actions</span></th>{/if}</tr></thead>{/if}
    <tbody>
      {#each now as r, i (key(r))}{@const h = heading(i)}{#if h != null}<tr class="grp"><th colspan={wide} scope="colgroup"><CellView c={h} /></th></tr>{/if}
        <tr class="t-row" class:link={clicks || open} class:off={off?.(r)} data-row>{#if boxes}<td class="pk">{@render box1(r)}</td>{/if}
          {#each T as c, j (`${j} ${c.node ?? c.label}`)}<td class:keep={tight && words(c.get(r)).length <= 12} class:right={c.right} class:mute={c.mute} class:mono={c.mono} class:nar={c.hideNarrow} class:adv={c.adv} style={j === 0 && indent?.(r) ? `padding-left:${8 + 18 * indent(r)}px` : undefined}>{#if j === 0}{#if indent?.(r)}<span class="mute" aria-hidden="true">└ </span>{/if}{@render name(r, c)}{:else}{@render inner(r, c)}{/if}</td>{/each}
          {#if acts || move}{@const a = actsOf(r)}<td class="ra-cell">{#if a}<RowActs label={label(r)} {...a} />{/if}</td>{/if}
        </tr>
        {#if open && opened[key(r)]}<tr class="inside"><td colspan={wide}>{@render open(r)}</td></tr>{/if}
      {:else}<tr><td colspan={wide} class="mute">Nothing matches.</td></tr>{/each}
    </tbody>
  </table></div>
  {/if}
  {#if pages > 1 || mine.pin}<Pager bind:page {pages} total={shown.length} per={PER} clears onPer={(n) => choose({ pin: n || undefined })} />{/if}
</Tile>

<style>
  .tools { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin-bottom: 8px; }
  .tools input { margin-left: auto; min-width: 0; max-width: 100%; box-sizing: border-box; height: 28px; background: var(--panel2); border: 1px solid var(--line); color: var(--text); border-radius: var(--r-sm); padding: 0 8px; font: inherit; }
  .fchip { background: var(--panel2); border: 1px solid var(--line); color: var(--mute); border-radius: var(--r-pill); padding: 3px 10px; font: inherit; font-size: var(--fs-sm); cursor: pointer; }
  .fchip.on { background: var(--acc); border-color: var(--acc); color: var(--on-acc); }
  .cnt { color: var(--text); font-size: var(--fs-sm); }
  .vsw { display: inline-flex; border: 1px solid var(--line); border-radius: var(--r-sm); overflow: hidden; }
  .vsw button { background: none; border: 0; color: var(--mute); padding: 1px 8px; cursor: pointer; font: inherit; }
  .vsw button.on { background: var(--panel2); color: var(--text); }
  .t-cards { display: flex; flex-wrap: wrap; gap: 10px; }
  .wide { flex: 1 0 100%; margin: 4px 0 0; font-size: var(--fs-sm); color: var(--mute); }
  .t-card { flex: 1 1 0; box-sizing: border-box; position: relative; overflow-wrap: anywhere; background: var(--panel2); border: 1px solid var(--line); border-radius: var(--r); padding: 8px 10px; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .t-card.link:hover { border-color: var(--acc); }
  .t-top { display: flex; align-items: center; gap: 10px; }
  .t-name { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
  .t-ico { flex: none; width: 34px; height: 34px; border-radius: var(--cell-r); display: grid; place-items: center; font-weight: 600; font-size: var(--fs-sm); color: var(--on-fill); }
  .t-tag { align-self: flex-start; font-size: 10px; padding: 2px 7px; border-radius: var(--r-pill); background: var(--vm-bg); color: var(--vm-fg); }
  .t-name > b { overflow-wrap: anywhere; font-weight: 600; font-size: 16px; }
  .t-name > b :global(.tic) { display: none; }
  .t-name > b :global(.obj) { white-space: normal; }
  .t-card small { color: var(--mute); font-size: var(--fs-sm); }
  .t-name > small { font-size: 11px; }
  :global(.ev-root.showadv) .t-line.adv { display: flex !important; }
  .t-line { display: flex; justify-content: space-between; align-items: center; gap: 10px; font-size: var(--fs-sm); }
  .t-line > span:first-child { color: var(--mute); }
  .t-line > span:first-child:has(+ span :global(.ub)) { width: 52px; flex: none; }
  .t-line > span:last-child:has(:global(.ub)) { flex: 1; }
  .t-line :global(.n.long) { white-space: normal; min-width: min(8.5em, 60%); text-wrap: balance; }
  .t-line :global(.with .ub) { min-width: 20px; }
  .t-line > span:last-child { text-align: right; min-width: 0; overflow-wrap: anywhere; }
  .t-ca { margin-top: auto; align-self: flex-end; }
  .scroll { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; color: var(--mute); font-weight: 500; font-size: var(--fs-sm); padding: 4px 8px; white-space: nowrap; border-bottom: 0; }
  .srt { background: none; border: 0; padding: 0; color: inherit; font: inherit; cursor: pointer; }
  .srt:hover, th[aria-sort] { color: var(--text); }
  .ar { display: inline-block; min-width: 1em; padding-left: 3px; }
  td { padding: var(--row-pad) 8px; border: 0; border-top: 1px solid var(--row-line); overflow-wrap: break-word; }
  .tight td { overflow-wrap: anywhere; padding-inline: 5px; }
  .tight td.keep { overflow-wrap: normal; }
  .tight th { white-space: normal; padding-inline: 5px; }
  .tight :global(.racts) { white-space: normal; flex-wrap: wrap; margin-left: 0; }
  .grp th { padding: 12px 8px 4px; border-top: 1px solid var(--row-line); font-weight: 600; }
  tr.t-row { position: relative; }
  tr.link:hover { background: var(--row-hover); }
  /* Not the box: fading it would put it under the link that covers the row. */
  .off > td:not(.ra-cell, .pk), .t-card.off > :not(.t-ca, .t-top), .t-card.off > .t-top > :not(.pickbox) { opacity: .55; }
  /* The name's link covers the whole row, so a middle click or "open in new tab" works anywhere on it. */
  .go { color: inherit; background: none; border: 0; padding: 0; font: inherit; text-align: left; cursor: pointer; }
  .go::after { content: ''; position: absolute; inset: 0; }
  .ra-cell, .t-ca, .t-open { position: relative; z-index: 1; }
  tr :global(.dot[title]), .t-card :global(.dot[title]) { position: relative; z-index: 1; }
  /* Row buttons show under the pointer or with the keyboard; touch screens always show them. */
  @media (hover: hover) {
    .ra-cell :global(.racts), .t-ca :global(.racts) { opacity: 0; }
    tr:hover > .ra-cell :global(.racts), .ra-cell:focus-within :global(.racts), .t-card:hover .t-ca :global(.racts), .t-ca:focus-within :global(.racts) { opacity: 1; }
  }
  .hang { display: inline-block; padding-left: calc(var(--dot-size) + 7px); text-indent: calc(-1 * (var(--dot-size) + 7px)); }
  .right { width: 1%; white-space: nowrap; text-align: right; }
  td.right { vertical-align: top; }
  .pk { width: 1px; }
  .pickbox { position: relative; z-index: 1; margin: 0; vertical-align: middle; }
  .inside > td { background: var(--panel2); padding: 10px 12px 12px; }
  .mute { color: var(--mute); }
  .mono { font-family: var(--font-mono); font-size: var(--fs-sm); }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .t-cards + :global(.pager), .scroll + :global(.pager) { margin-top: 8px; }
  @media (max-width: 700px) { .nar { display: none; } }
</style>
