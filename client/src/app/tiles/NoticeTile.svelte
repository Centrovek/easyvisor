<script lang="ts">
  // A note, warning or problem, with optional buttons.
  import Buttons from './Buttons.svelte';
  import CellView from './CellView.svelte';
  import { Slot, theHeights } from './heights.svelte';
  import { flexOf, type Width } from './widths';
  import type { Btn, Cell } from './types';
  let { kind = 'info', title, text, buttons = [], width = 'row', adv = false }: { kind?: 'info' | 'warn' | 'bad' | 'ok'; title?: Cell; text?: Cell; buttons?: (Btn | null | undefined | false | '')[]; width?: Width; adv?: boolean } = $props();
  const slot = new Slot(), heights = theHeights();
  let box = $state<HTMLElement>(), inner = $state<HTMLElement>();
  $effect(() => { slot.box = box; slot.inner = inner; if (box && inner && heights) return heights.add(slot); });
</script>

<section class="ntc k-{kind}" style={flexOf(width)} class:adv role="note" data-tile="notice" bind:this={box}><div bind:this={inner}>
  {#if title}<b><CellView c={title} /></b>{/if}{#if text}<div class="tx" class:only={!title}><CellView c={text} /></div>{/if}
  {#if buttons.some(Boolean)}<div class="nb"><Buttons small list={buttons} /></div>{/if}
</div></section>

<style>
  .ntc { border: 1px solid var(--line); border-left: 4px solid var(--acc); background: var(--panel); border-radius: var(--r); padding: var(--tile-pad); min-width: 0; max-width: 100%; box-sizing: border-box; }
  .ntc.k-warn { border-left-color: var(--warn); }
  .ntc.k-bad { border-left-color: var(--bad); }
  .ntc.k-ok { border-left-color: var(--ok); }
  b { font-weight: 600; }
  .tx { margin-top: 4px; color: var(--mute); }
  .tx.only { margin: 0; }
  .nb { display: flex; gap: 6px; margin-top: 10px; }
</style>
