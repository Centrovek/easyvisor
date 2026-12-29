<script lang="ts">
  // Shows a note's Markdown (lib/markdown.ts makes it safe).
  import { renderMarkdown } from '../lib/markdown';
  import type { Look } from '../lib/scriptnotes';
  let { text, look }: { text: string; /** for the notes a community script wrote */ look?: Look } = $props();
  let box = $state<HTMLElement>();
  $effect(() => { box?.replaceChildren(renderMarkdown(text, look)); });
</script>

<div class="md" bind:this={box}></div>

<style>
  .md { line-height: 1.5; overflow-wrap: anywhere; }
  .md > :global(:first-child) { margin-top: 0; }
  .md > :global(:last-child) { margin-bottom: 0; }
  .md :global(:is(h1, h2, h3, h4, h5, h6)) { margin: 16px 0 6px; font-size: 15px; text-transform: none; letter-spacing: 0; color: var(--text); }
  .md :global(h1) { font-size: 20px; }
  .md :global(h2) { font-size: 17px; }
  .md :global(p), .md :global(ul), .md :global(ol) { margin: 6px 0; }
  .md :global(a) { color: var(--acc); }
  .md :global(pre) { background: var(--panel2); border-radius: var(--r-sm); padding: 8px 10px; overflow: auto; }
  .md :global(blockquote) { margin: 6px 0; padding-left: 12px; border-left: 3px solid var(--line); color: var(--mute); }
  .md :global(img) { max-width: 100%; }
  .md :global(img.app) { display: block; width: 64px; height: 64px; object-fit: contain; filter: drop-shadow(0 0 1px var(--mute)); }
  .md :global(img.by) { width: 22px; height: 22px; vertical-align: middle; }
  .md :global(table) { width: auto; }
</style>
