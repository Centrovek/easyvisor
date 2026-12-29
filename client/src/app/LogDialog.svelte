<script lang="ts">
  // Shows a log (lib/logview.svelte.ts). A running task's log follows along
  // until you scroll up, and the task can be stopped here.
  import Modal from './Modal.svelte';
  import { saveText } from '../lib/inapp';
  import { plain } from '../lib/rights';
  import { logview, closeLog } from '../lib/logview.svelte';
  import { taskOk } from '../lib/api';

  let lines = $state<string[]>([]);
  let loaded = $state(false);
  let err = $state('');
  let st = $state<{ running: boolean; status?: string } | null>(null);
  /** It was still running here, so the log keeps one height while lines come in and when it ends. */
  let steady = $state(false);
  let pre = $state<HTMLElement>();

  $effect(() => {
    const s = logview.spec;
    lines = []; loaded = false; st = null; err = ''; steady = false;
    if (!s) return;
    let off = false, timer: ReturnType<typeof setTimeout>;
    let n = 0;
    const tick = async () => {
      // the state first, so the last lines are read after the task has ended
      const now = s.state ? await s.state() : null;
      let l: string[] = [];
      try { l = await s.lines(n); } catch (e) { if (!off) err = plain(e); }
      if (off) return;
      const end = !pre || pre.scrollHeight - pre.scrollTop - pre.clientHeight < 40;
      const first = !loaded;
      n += l.length;
      if (l.length) lines = [...lines, ...l];
      loaded = true; if (now) st = now; if (now?.running) steady = true;
      if (end && (now?.running || !first)) requestAnimationFrame(() => pre?.scrollTo(0, pre.scrollHeight));
      if (s.state && (now ? now.running : st?.running)) timer = setTimeout(tick, 1000);
    };
    tick();
    return () => { off = true; clearTimeout(timer); };
  });

  function save() {
    saveText(logview.spec!.file, lines.join('\n') + '\n');
  }
</script>

{#if logview.spec}
  {@const s = logview.spec}
  {#key s}
    <Modal title={s.title} size="l" onclose={closeLog}>
      {#snippet sub()}{s.sub}{#if st}{s.sub ? ' · ' : ''}<span class="dot {st.running ? 'w' : taskOk(st.status) ? '' : 'b'}"></span>{st.running ? 'running' : st.status ?? 'finished'}{/if}{/snippet}
      <pre class="d-code log" class:steady bind:this={pre}>{loaded ? err || lines.join('\n') || '(empty)' : 'Loading…'}</pre>
      {#snippet left()}
        {#if st?.running && s.stop}<button type="button" class="btn r" onclick={s.stop}>Stop task</button>{/if}
        <button type="button" class="btn g" disabled={!lines.length} onclick={save}>Download</button>
      {/snippet}
      {#snippet actions()}<button type="button" class="btn" onclick={closeLog}>Close</button>{/snippet}
    </Modal>
  {/key}
{/if}

<style>
  /* scrolls by itself, so it can follow along */
  .log { margin: 0; min-height: 120px; max-height: calc(100dvh - 220px); overflow: auto; }
  .steady { height: min(420px, calc(100dvh - 220px)); }
</style>
