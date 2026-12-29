<script lang="ts">
  import { CustomTile } from './tiles';
  // The "Console text" card on the Appearance page (lib/consolefont.ts).
  import { fontProblem, readFont, saveFont } from '../lib/consolefont';
  let f = $state(readFont());
  let msg = $state<{ bad?: boolean; text: string } | null>(null);
  function save(e?: Event) {
    e?.preventDefault();
    const bad = fontProblem(f);
    if (bad) { msg = { bad: true, text: bad }; return; }
    try { saveFont(f); msg = { text: 'Saved. Consoles you open from now on use it.' }; } catch { msg = { bad: true, text: "This browser doesn't let the page keep settings." }; }
  }
  function reset() { f = { fontSize: '', fontFamily: '', letterSpacing: '', lineHeight: '' }; save(); }
</script>

<!-- custom: a form that stays open, with the browser's own settings -->
<CustomTile title="Console text">
  <p class="mute">For shells and container consoles, in this browser. The standard page uses the same settings. Empty means the default.</p>
  <form onsubmit={save}>
    <label>Size<input inputmode="numeric" placeholder="15" size="4" bind:value={f.fontSize} /></label>
    <label class="grow">Font<input placeholder="default, or like: Fira Code, monospace" bind:value={f.fontFamily} /></label>
    <label>Space between letters<input inputmode="numeric" placeholder="0" size="4" bind:value={f.letterSpacing} /></label>
    <label>Line height<input inputmode="decimal" placeholder="1" size="4" bind:value={f.lineHeight} /></label>
    <button class="btn">Save</button> <button type="button" class="btn g" onclick={reset}>Reset</button>
  </form>
  {#if msg}<p role="status" style="color:{msg.bad ? 'var(--bad-text)' : 'var(--ok-text)'}">{msg.text}</p>{/if}
</CustomTile>

<style>
  .mute { color: var(--mute); margin-top: 0; }
  form { display: flex; gap: 10px; flex-wrap: wrap; align-items: end; }
  label { display: flex; flex-direction: column; gap: 4px; font-size: var(--fs-sm); color: var(--mute); }
  .grow { flex: 1; min-width: 200px; }
  input { height: 28px; background: var(--panel2); border: 1px solid var(--line); color: var(--text); border-radius: var(--r-sm); font: inherit; padding: 0 8px; }
</style>
