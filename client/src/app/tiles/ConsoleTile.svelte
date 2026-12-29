<script lang="ts">
  // An embedded console (terminal or VNC) from the stock console page.
  import Tile from './Tile.svelte';
  import type { Frame } from './types';
  let { src, height = 280, title = '', buttons = [], ...frame }: Frame & { src: string | null; height?: number } = $props();
  let on = $state(false);
</script>

<Tile {...frame} {title} buttons={[...buttons, { label: on ? 'Close' : 'Connect', run: () => (on = !on) }]} loading={src === null} kind="console">
  {#if on && src}<iframe title={typeof title === 'string' ? title : 'Console'} {src} style="height:{height}px" allow="clipboard-read; clipboard-write"></iframe>
  {:else}<div class="off" style="height:{Math.min(height, 120)}px">Not connected. Connect opens a live session.</div>{/if}
</Tile>

<style>
  iframe { width: 100%; border: 0; border-radius: var(--cell-r); background: var(--term-bg); display: block; }
  .off { display: grid; place-items: center; background: var(--bg); border-radius: var(--cell-r); color: var(--mute); font-size: var(--fs-sm); }
</style>
