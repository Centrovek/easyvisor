<script lang="ts">
  // The "Usage bars" card on the Appearance page (lib/barstyle.svelte.ts).
  import { CustomTile } from './tiles';
  import Bar from './tiles/Bar.svelte';
  import { barStyle, setBars } from '../lib/barstyle.svelte';
  const WAYS: [boolean, string][] = [[true, 'Inside the bar'], [false, 'Beside the bar']];
</script>

<!-- custom: each choice shows what it looks like -->
<CustomTile title="Usage bars">
  <p class="mute">Where the number goes on bars such as CPU and memory, in this browser.</p>
  <div class="ways" role="radiogroup" aria-label="Usage bars">
    {#each WAYS as [inside, name] (name)}
      <button role="radio" aria-checked={barStyle.inside === inside} onclick={() => setBars(inside)}><b>{name}</b>
        {#each [35, 95] as v (v)}<Bar b={{ value: v, max: 100 }} text="{v}%" {inside} />{/each}</button>
    {/each}
  </div>
</CustomTile>

<style>
  .mute { color: var(--mute); margin-top: 0; }
  .ways { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; max-width: 520px; }
  button { display: flex; flex-direction: column; gap: 8px; background: var(--panel2); border: 1px solid var(--line); border-radius: var(--r); padding: 10px; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
  button > :global(span) { width: 100%; }
  b { font-weight: 600; }
  button[aria-checked=true] { border-color: var(--acc); box-shadow: 0 0 0 1px var(--acc); }
</style>
