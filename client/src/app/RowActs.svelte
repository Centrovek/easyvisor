<script lang="ts">
  // Small edit / delete buttons at the end of a list row. Clicks don't reach the row.
  // `no`: why the user can't use them, '' when they can. An extra button can have its own as a fourth part.
  import { lock } from '../lib/rights.svelte';
  let { edit, del, extra = [], label = '', no = '', noDel = no, editTitle = 'Edit' }: { edit?: () => void; del?: () => void; extra?: [string, string, () => void, string?][]; label?: string; no?: string; /** when deleting takes another right than editing */ noDel?: string; editTitle?: string } = $props();
  const stop = (f: () => void) => (e: Event) => { e.stopPropagation(); e.preventDefault(); f(); };
</script>

<span class="racts">
  {#each extra as [icon, title, f, own] (title)}<button class="ra" {...lock(own ?? no, false, title)} aria-label="{title} {label}" onclick={stop(f)}>{icon}</button>{/each}
  {#if edit}<button class="ra" {...lock(no, false, editTitle)} aria-label="{editTitle} {label}" onclick={stop(edit)}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>{/if}
  {#if del}<button class="ra del" {...lock(noDel, false, 'Delete')} aria-label="Delete {label}" onclick={stop(del)}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg></button>{/if}
</span>

<style>
  .racts { display: inline-flex; gap: 2px; margin-left: 8px; vertical-align: middle; white-space: nowrap; }
  .ra { background: none; border: 1px solid transparent; color: var(--mute); border-radius: var(--r-sm); width: 24px; height: 24px; display: inline-grid; place-items: center; cursor: pointer; padding: 0; font: inherit; font-size: 12px; }
  .ra:disabled { opacity: .4; cursor: not-allowed; }
  .ra:not(:disabled):hover { border-color: var(--line); color: var(--text); background: var(--panel2); }
  .ra.del:not(:disabled):hover { color: var(--bad); }
</style>
