<script lang="ts">
  import { T } from '../lib/tokens.gen';
  // « ‹ page N of M › »: first, previous, a page number you can type, next,
  // last. Stays one short row however many pages there are.
  let { page = $bindable(0), pages, total, per, onPer, clears = false }: { page: number; pages: number; total: number; per: number; onPer?: (n: number) => void; /** an emptied box asks for 0: as many as fit */ clears?: boolean } = $props();
  // With onPer, clicking the "1–10" range lets you type how many to show per page (3 at least).
  let perEdit = $state(false);
  let perTyped = $state('');
  let perW = 0;
  let quit = false;
  const setPer = () => { perEdit = false; if (quit) { quit = false; return; } const n = parseInt(perTyped, 10); if (n) { onPer?.(Math.max(T.perPageMin, n)); page = 0; } else if (clears) { onPer?.(0); page = 0; } };
  // The box reads "1 of 2"; clicking into it leaves just the page number,
  // selected, to type over. Enter or leaving the box goes there.
  let typed = $state('');
  let editing = $state(false);
  // While typing, a box keeps the width it had, rather than shrinking to the digits.
  const hold = (el: HTMLInputElement) => { el.style.width = el.offsetWidth + 'px'; el.style.fieldSizing = 'fixed'; };
  const free = (el: HTMLInputElement) => { el.style.width = ''; el.style.fieldSizing = ''; };
  const go = (p: number) => { if (p >= 0 && !Number.isNaN(p)) page = Math.max(0, Math.min(pages - 1, p)); typed = ''; };
</script>

<div class="pager">
  {#if onPer && perEdit}
    <span><input class="pg per" aria-label="How many per page" inputmode="numeric" value={perTyped}
      oninput={(e) => (perTyped = e.currentTarget.value.replace(/\D/g, ''))}
      onkeydown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { quit = true; e.currentTarget.blur(); } }}
      onblur={setPer} {@attach (el) => { el.style.width = Math.max(40, Math.min(perW, 80)) + 'px'; el.style.fieldSizing = 'fixed'; el.focus(); el.select(); }} /> per page · {total} in all</span>
  {:else if onPer}
    <button class="rng" title={clears ? 'Click to set how many show per page; empty it to fit the screen' : 'Click to change how many show per page'} onclick={(e) => { perW = e.currentTarget.offsetWidth; perTyped = String(per); perEdit = true; }}>{total ? `${page * per + 1}–${Math.min(total, (page + 1) * per)} of ${total}` : '0 of 0'}</button>
  {:else}
    <span>{total ? `${page * per + 1}–${Math.min(total, (page + 1) * per)} of ${total}` : '0 of 0'}</span>
  {/if}<span class="sp"></span>
  <button title="First page" disabled={page === 0} onclick={() => go(0)}>«</button>
  <button title="Previous page" disabled={page === 0} onclick={() => go(page - 1)}>‹</button>
  <input class="pg" aria-label="Page" inputmode="numeric" value={editing ? typed : `${page + 1} of ${pages}`}
    onfocus={(e) => { hold(e.currentTarget); editing = true; typed = String(page + 1); const el = e.currentTarget; requestAnimationFrame(() => el.select()); }}
    oninput={(e) => (typed = e.currentTarget.value.replace(/\D/g, ''))}
    onkeydown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { typed = ''; e.currentTarget.blur(); } }}
    onblur={(e) => { free(e.currentTarget); editing = false; if (typed) go(+typed - 1); typed = ''; }} />
  <button title="Next page" disabled={page >= pages - 1} onclick={() => go(page + 1)}>›</button>
  <button title="Last page" disabled={page >= pages - 1} onclick={() => go(pages - 1)}>»</button>
</div>

<style>
  .pager { display: flex; align-items: center; gap: 4px; flex-wrap: nowrap; white-space: nowrap; }
  .sp { flex: 1; }
  .rng { background: none !important; border: 1px dashed transparent !important; color: inherit !important; font: inherit; padding: 2px 6px !important; cursor: text; border-radius: 6px; }
  .rng:hover { border-color: var(--line) !important; }
  .pg.per { min-width: 2em; }
  /* The boxes grow and shrink with their text ("1 of 2", "12 of 140"). */
  .pg { field-sizing: content; min-width: 2.5em; max-width: 12em; height: 26px; text-align: center; background: var(--panel2); border: 1px solid var(--line); color: var(--text); border-radius: 6px; font: inherit; padding: 0 8px; }
</style>
