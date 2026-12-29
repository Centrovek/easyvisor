<script lang="ts">
  // Numbered steps, each done, current, waiting, failed or left out. A step
  // can hold steps of its own (a node, and what is done on it), lines that say
  // what is going on, and buttons such as Try again.
  import Tile from './Tile.svelte';
  import CellView from './CellView.svelte';
  import Buttons from './Buttons.svelte';
  import { cellText } from './cell';
  import type { Empty, Frame, Step } from './types';
  let { steps, empty = { title: 'Nothing to do' }, summary, ...frame }: Frame & { steps: Step[] | null; empty?: Empty; summary?: string } = $props();
  const SAY: Record<Step['state'], string> = { done: 'Done', now: 'In progress', wait: 'Waiting', bad: 'Failed', skip: 'Skipped' };
  const MARK: Record<string, string> = { done: '✓', bad: '!', skip: '–' };
  const over = $derived((steps ?? []).filter((s) => s.state === 'done' || s.state === 'skip').length);
  // what the person opened or closed; anything else follows its state
  let mine = $state<Record<string, boolean>>({});
  const keyOf = (s: Step, i: number, up: string) => `${up}/${s.key ?? (cellText(s.title) || i)}`;
  const isOpen = (s: Step, k: string) => mine[k] ?? (s.state === 'now' || s.state === 'bad');
</script>

{#snippet level(list: Step[], up: string)}
  <ol class:child={!!up}>{#each list as s, i (keyOf(s, i, up))}{@const k = keyOf(s, i, up)}<li class="k-{s.state}" aria-current={s.state === 'now' ? 'step' : undefined}>
    <span class="no" title={SAY[s.state]} role="img" aria-label={SAY[s.state]}>{MARK[s.state] ?? i + 1}</span>
    <div class="what">
      <div class="top">{#if s.steps?.length}<button class="exp" aria-expanded={isOpen(s, k)} onclick={() => (mine[k] = !isOpen(s, k))}><span aria-hidden="true">{isOpen(s, k) ? '▾' : '▸'}</span> <b><CellView c={s.title} /></b></button>{:else}<b><CellView c={s.title} /></b>{/if}
        {#if s.buttons?.length}<span class="bt"><Buttons small list={s.buttons} /></span>{/if}{#if s.time}<span class="tm">{s.time}</span>{/if}</div>
      {#if s.text}<div class="tx"><CellView c={s.text} /></div>{/if}
      {#if s.progress != null}<div class="pr" role="progressbar" aria-label={cellText(s.title)} aria-valuenow={Math.round(s.progress * 100)} aria-valuemin="0" aria-valuemax="100"><i style="width:{Math.max(0, Math.min(1, s.progress)) * 100}%"></i></div>{/if}
      {#each s.lines ?? [] as l, j (j)}<div class="said"><CellView c={l} /></div>{/each}
      {#if s.steps?.length && isOpen(s, k)}{@render level(s.steps, k)}{/if}
    </div>
  </li>{/each}</ol>
{/snippet}

<Tile {...frame} loading={steps === null} empty={steps && !steps.length ? empty : null} summary={summary ?? (steps?.length ? `${over} of ${steps.length} done` : '')} kind="steps">{@render level(steps ?? [], '')}</Tile>

<style>
  ol { list-style: none; margin: 0; padding: 0; }
  ol.child { margin-top: 10px; }
  li { position: relative; display: flex; gap: 12px; padding-bottom: 14px; }
  li:last-child { padding-bottom: 0; }
  li:not(:last-child)::before { content: ''; position: absolute; left: 12px; top: 26px; bottom: 0; width: 2px; background: var(--line); }
  li.k-done:not(:last-child)::before { background: var(--ok); }
  .child > li:not(:last-child)::before { left: 9px; top: 20px; }
  .no { flex: none; width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; border: 2px solid var(--line); background: var(--panel); color: var(--mute); font-size: var(--fs-sm); font-weight: 600; }
  .child .no { width: 20px; height: 20px; font-size: 11px; }
  .k-done > .no { border-color: var(--ok); color: var(--ok); }
  .k-now > .no { background: var(--acc); border-color: var(--acc); color: var(--on-acc); }
  .k-bad > .no { background: var(--bad); border-color: var(--bad); color: var(--on-fill); }
  .what { flex: 1; min-width: 0; padding-top: 2px; }
  .child .what { padding-top: 0; }
  .top { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .top b { font-weight: 600; }
  .child .top b { font-weight: 500; }
  .k-wait > .what > .top b, .k-skip > .what > .top b { color: var(--mute); font-weight: 500; }
  .exp { background: none; border: 0; padding: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .tm { margin-left: auto; color: var(--mute); font-size: var(--fs-sm); }
  .tx, .said { color: var(--mute); }
  .k-bad > .what > .tx { color: var(--bad-text); }
  .said { font-size: var(--fs-sm); padding-top: 2px; }
  .pr { height: 6px; margin: 6px 0; background: var(--line); border-radius: var(--cell-r); overflow: hidden; }
  .pr i { display: block; height: 100%; background: var(--acc); transition: width .3s; }
</style>
