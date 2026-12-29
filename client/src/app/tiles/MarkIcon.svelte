<script lang="ts">
  // The mark before a line: done, look at this, wrong, under way, still to come.
  import type { Mark } from './types';
  let { k }: { k: Mark['k'] } = $props();
  const SAY = { ok: 'Good', warn: 'Look at this', bad: 'Wrong', run: 'In progress', wait: 'Still to come' };
</script>

<svg class="k-{k}" role="img" aria-label={SAY[k]} width="20" height="20" viewBox="0 0 24 24">
  {#if k === 'ok'}<path d="M5 12.5l4.5 4.5L19 7.5" />{:else if k === 'warn'}<path d="M12 5v8M12 17.5v.5" />{:else if k === 'bad'}<path d="M6 6l12 12M18 6L6 18" />{:else if k === 'run'}<path d="M12 4a8 8 0 1 1-8 8" />{:else}<circle cx="12" cy="12" r="3" />{/if}
</svg>

<style>
  svg { flex: none; fill: none; stroke: var(--mute); stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
  .k-ok { stroke: var(--ok); }
  .k-warn { stroke: var(--warn); }
  .k-bad { stroke: var(--bad); }
  .k-run { stroke: var(--acc); animation: turn 1.4s linear infinite; }
  @keyframes turn { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .k-run { animation: none; } }
</style>
