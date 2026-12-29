<script lang="ts">
  // Appearance: pick a theme, import a theme file, save it for everyone on this
  // node (the agent's themes folder), or download one to share. See docs/THEMES.md.
  import { said } from '../../lib/lang';
  import { themes, allThemes, useTheme, validate, saveLocal, removeLocal, uploadTheme, deleteAgentTheme, exportTheme, loadAgentThemes, type Theme, type ThemeFile } from '../../lib/theme.svelte';
  import { CustomTile, Page } from '../tiles';
  import IconChoice from '../IconChoice.svelte';
  import UsageBars from '../UsageBars.svelte';
  import ConsoleFont from '../ConsoleFont.svelte';
  import { go } from '../router.svelte';
  import { renew } from '../../lib/api';
  import { askServer, server } from '../../lib/server.svelte';
  import { T } from '../../lib/tokens.gen';

  let msg = $state<{ bad?: boolean; text: string } | null>(null);
  let busy = $state(false);
  let picked = $state<ThemeFile | null>(null);
  let input = $state<HTMLInputElement>();
  $effect(() => { void askServer(); }); // for the text about saving on the node

  const SWATCH = ['bg', 'panel', 'line', 'text', 'acc', 'ok', 'warn', 'bad', 'vm-fg', 'ct-fg'];
  const val = (t: Theme, k: string) => t.tokens[k] ?? (T as Record<string, string | number>)[k.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase())];
  const SRC = { template: 'Comes with Easyvisor', agent: 'Saved on this node', browser: 'Only in this browser' };

  async function onFile(e: Event) {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    (e.currentTarget as HTMLInputElement).value = '';
    if (!f) return;
    if (f.size > 64 * 1024) { msg = { bad: true, text: 'That file is too big for a theme (64 KB at most).' }; return; }
    let json: unknown;
    try { json = JSON.parse(await f.text()); } catch { msg = { bad: true, text: `${f.name} isn't valid JSON.` }; return; }
    const v = validate(json);
    if (!v.theme) { msg = { bad: true, text: v.problems.join(' ') }; return; }
    picked = v.theme;
    msg = { text: `“${v.theme.name}” read: ${Object.keys(v.theme.tokens).length} values${v.problems.length ? `, skipped ${v.problems.length}: ${v.problems.join(' ')}` : ''}.` };
  }
  function keep() { if (!picked) return; useTheme(saveLocal(picked)); msg = { text: `Using “${picked.name}”, kept in this browser.` }; picked = null; }
  async function share(t: ThemeFile) {
    busy = true;
    try { const err = await uploadTheme(t, await renew()); msg = err ? { bad: true, text: err } : { text: `“${t.name}” saved on this node; everyone using it can pick it.` }; if (!err && picked === t) picked = null; }
    catch (e) { msg = { bad: true, text: String(e) }; }
    busy = false;
  }
  async function del(t: Theme) {
    if (t.source === 'browser') return removeLocal(t.id);
    busy = true;
    try { const err = await deleteAgentTheme(t.id, await renew()); msg = err ? { bad: true, text: err } : { text: `“${t.name}” removed from this node.` }; }
    catch (e) { msg = { bad: true, text: String(e) }; }
    busy = false;
  }
</script>

<Page title="Appearance" sub="Pick how Easyvisor looks for you. The choice is kept in this browser.">
  <!-- custom: every theme is shown in its own colours, which no list card can do -->
  <CustomTile title="Themes"><div class="tgrid">
    {#each allThemes() as t (t.id)}
      <div class="tcard" class:on={themes.current === t.id} role="button" tabindex="0" onclick={() => useTheme(t.id)} onkeydown={(e) => e.key === 'Enter' && useTheme(t.id)}>
        <div class="prev" style="background:{val(t, 'bg')};border-color:{val(t, 'line')}">
          <div class="pp" style="background:{val(t, 'panel')};color:{val(t, 'text')};border-color:{val(t, 'line')}">Aa <span style="color:{val(t, 'mute')}">text</span></div>
          <div class="sw">{#each SWATCH.slice(4) as k (k)}<i style="background:{val(t, k)}" title={k}></i>{/each}</div>
        </div>
        <b>{said(t.name)}{#if themes.current === t.id} <span class="tick">✓ in use</span>{/if}</b>
        <small>{said(t.description) ?? ''}</small>
        <small class="src">{SRC[t.source]}</small>
        <div class="acts" role="presentation" onclick={(e) => e.stopPropagation()} onkeydown={() => {}}>
          <button class="btn g" onclick={() => go(`appearance/${t.id}`)} title={t.source === 'template' ? 'Make a copy to edit' : 'Edit this theme'}>{t.source === 'template' ? 'Edit a copy' : 'Edit'}</button>
          <button class="btn g" onclick={() => exportTheme(t)} title="Download as a theme file">Download</button>
          {#if t.source === 'browser' && themes.agentOk}<button class="btn g" disabled={busy} onclick={() => share(t)}>Save on node</button>{/if}
          {#if t.source !== 'template'}<button class="btn g" disabled={busy} onclick={() => del(t)}>Remove</button>{/if}
        </div>
      </div>
    {/each}
  </div></CustomTile>

  <!-- custom: picking a file, then what to do with it -->
  <CustomTile title="Add a theme">
    <p class="mute">A theme is a small JSON file: a name and the values it changes. Start from any theme's Download, edit it, and load it here. <code>docs/THEMES.md</code> lists every value.</p>
    <input type="file" accept=".json,application/json" bind:this={input} onchange={onFile} hidden />
    <button class="btn" onclick={() => input?.click()}>Load a theme file…</button>
    {#if picked}
      <div class="row" style="margin-top:10px"><span>“{picked.name}”: {Object.keys(picked.tokens).length} values</span>
        <span><button class="btn g" onclick={keep}>Use in this browser</button>{#if themes.agentOk} <button class="btn g" disabled={busy} onclick={() => share(picked!)}>Save on this node</button>{/if}</span></div>
    {/if}
    {#if msg}<p style="color:{msg.bad ? 'var(--bad-text)' : 'var(--ok-text)'}">{msg.text}</p>{/if}
    <p class="mute" style="margin-bottom:0">{themes.agentOk ? 'Saving on this node puts the file in the agent’s themes folder, so everyone who uses this node can pick it. It needs a Proxmox user allowed to change the system (Sys.Modify).' : server.here ? 'Easyvisor’s web server can’t save themes on the node yet, so they are kept in this browser only.' : 'The Easyvisor agent isn’t answering on this node, so themes can only be kept in this browser.'}{#if themes.agentOk || !server.here} <button class="btn g" onclick={loadAgentThemes}>Check again</button>{/if}</p>
  </CustomTile>
  <IconChoice />
  <UsageBars />
  <ConsoleFont />
</Page>

<style>
  .tgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
  .tcard { background: var(--panel); border: 1px solid var(--line); border-radius: var(--r); padding: 10px; cursor: pointer; display: flex; flex-direction: column; gap: 4px; }
  .tcard:hover { border-color: var(--mute); }
  .tcard.on { border-color: var(--acc); box-shadow: 0 0 0 1px var(--acc); }
  .prev { height: 84px; border: 1px solid; border-radius: var(--r-sm); padding: 10px; display: flex; flex-direction: column; justify-content: space-between; margin-bottom: 4px; }
  .pp { border: 1px solid; border-radius: var(--r-sm); padding: 4px 8px; font-size: var(--fs-sm); width: fit-content; }
  .sw { display: flex; gap: 4px; }
  .sw i { width: 18px; height: 10px; border-radius: 3px; }
  .tcard small { color: var(--mute); }
  .src { font-size: 11px; }
  .tick { color: var(--acc); font-weight: 400; font-size: var(--fs-sm); }
  .acts { display: flex; gap: 6px; margin-top: 6px; flex-wrap: wrap; }
  .mute { color: var(--mute); }
</style>
