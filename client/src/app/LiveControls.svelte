<script lang="ts">
  // How far back a page's live graphs go, and holding them still.
  import { feed, pause, setMinutes, WINDOWS } from '../lib/livefeed.svelte';
</script>

<select value={feed.minutes} onchange={(e) => setMinutes(+e.currentTarget.value)} aria-label="How far back the live graphs go">{#each WINDOWS as m (m)}<option value={m}>Last {m} minutes</option>{/each}</select><button class="ibtn" title={feed.paused ? 'Let the graphs go on' : 'Hold the graphs still'} aria-label={feed.paused ? 'Let the graphs go on' : 'Hold the graphs still'} aria-pressed={feed.paused} onclick={() => pause(!feed.paused)}>{feed.paused ? '▶' : '⏸'}</button>
