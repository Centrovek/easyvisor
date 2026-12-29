<script lang="ts">
  // The "Icon" card on the Appearance page (lib/appicon.svelte.ts).
  import { CustomTile } from './tiles';
  import { appIcon, hasTabIcon, ICONS, setIcon, type IconName } from '../lib/appicon.svelte';
  import { inApp } from '../lib/inapp';
  const WAYS: [IconName, string][] = [['plain', 'Only the E'], ['first', 'From P to E']];
</script>

<!-- custom: each choice shows what it looks like -->
<CustomTile title="Icon">
  <p class="mute">{hasTabIcon() && !inApp ? 'Easyvisor’s icon at the top of the page and in the browser tab, in this browser.' : 'Easyvisor’s icon at the top of the page.'}</p>
  <div class="ways" role="radiogroup" aria-label="Icon">
    {#each WAYS as [name, label] (name)}
      <button role="radio" aria-checked={appIcon.name === name} onclick={() => setIcon(name)}><img src={ICONS[name]} alt="" width="56" height="56" /><b>{label}</b></button>
    {/each}
  </div>
</CustomTile>

<style>
  .mute { color: var(--mute); margin-top: 0; }
  .ways { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; max-width: 520px; }
  button { display: flex; align-items: center; gap: 12px; background: var(--panel2); border: 1px solid var(--line); border-radius: var(--r); padding: 10px; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
  b { font-weight: 600; }
  button[aria-checked=true] { border-color: var(--acc); box-shadow: 0 0 0 1px var(--acc); }
</style>
