<script lang="ts">
  // The parts of a long job, for the bar above a page's tiles. `at`: the one it is at; past the last one, all are done.
  let { parts, at }: { parts: string[]; at: number } = $props();
</script>

<ol aria-label="Progress">{#each parts as p, i (p)}<li class={i < at ? 'done' : i === at ? 'now' : 'wait'} aria-current={i === at ? 'step' : undefined}><span class="ln"></span><span class="tx"><b>{i < at ? '✓' : i + 1}</b>{p}</span></li>{/each}</ol>

<style>
  ol { list-style: none; margin: 0 0 6px; padding: 0; display: flex; flex-wrap: wrap; gap: 14px; flex: 1; }
  li { flex: 1 1 200px; display: flex; flex-direction: column; gap: 10px; color: var(--mute); --c: var(--line); }
  .ln { height: 4px; border-radius: var(--r-pill); background: var(--c); }
  .tx { display: flex; gap: 10px; align-items: center; font-size: 15px; }
  b { width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; font-size: 13px; font-weight: 700; background: var(--panel2); }
  .done { --c: var(--ok); color: var(--text); }
  .now { --c: var(--acc); color: var(--text); font-weight: 600; }
  .now b { background: var(--acc); color: var(--on-acc); }
  .done b { background: var(--ok); color: var(--bg); }
  @media (max-width: 700px) { li { flex-basis: 80px; } .tx { font-size: 13px; } }
</style>
