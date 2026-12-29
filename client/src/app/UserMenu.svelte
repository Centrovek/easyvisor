<script lang="ts">
  // Your own settings, and signing out.
  import RiskDialog from './RiskDialog.svelte';
  import { nav } from './router.svelte';
  import { openTfa } from '../lib/access.svelte';
  import { setPassword } from '../lib/editors';
  import { signOut } from '../lib/api';
  import { dock } from '../lib/consoles.svelte';
  import { chooseLanguage } from '../lib/chooselanguage';
  import { advanced, toggleAdvanced } from '../lib/advanced.svelte';
  import { ask } from '../lib/confirm.svelte';
  import { inApp, showServers } from '../lib/inapp';
  import { phone } from '../lib/phone.svelte';

  let { user }: { user: string } = $props();
  let open = $state(false);
  let risk = $state(false);
  let box = $state<HTMLElement>();
  const run = (f: () => void) => () => { open = false; f(); };
  async function leave() {
    const n = dock.open.length;
    if (await ask({ level: 'quick', title: 'Sign out?', body: `${inApp ? 'You need your password to sign in again.' : 'This also signs you out of the standard Proxmox page in this browser.'}${n ? ` ${n === 1 ? 'The open console closes' : `The ${n} open consoles close`}.` : ''}`, ok: 'Sign out' })) signOut();
  }
</script>

<svelte:window onkeydown={(e) => { if (open && e.key === 'Escape') open = false; }} onclick={(e) => { if (open && box && !e.composedPath().includes(box)) open = false; }} />
<div class="um" bind:this={box} onfocusout={(e) => { if (!box?.contains(e.relatedTarget as Node)) open = false; }}>
  <button class="pill me" aria-haspopup="menu" aria-expanded={open} onclick={() => (open = !open)}>{phone.on ? user.split('@')[0] : user} ▾</button>
  {#if open}<div class="umenu" role="menu" tabindex="-1" onmousedown={(e) => e.preventDefault()}>
    <button role="menuitem" onclick={run(() => openTfa(user))}>Two-factor sign-in</button>
    <button role="menuitem" onclick={run(() => setPassword(user))}>Change password</button>
    <button role="menuitem" onclick={run(chooseLanguage)}>Language</button>
    <button role="menuitemcheckbox" aria-checked={advanced.on} onclick={run(toggleAdvanced)}>{advanced.on ? 'Hide advanced details' : 'Show advanced details'}</button>
    <a role="menuitem" href="#/appearance" onclick={(e) => { nav('appearance')(e); open = false; }}>Appearance</a>
    {#if inApp}<button role="menuitem" onclick={run(showServers)}>Servers</button>{/if}
    <button role="menuitem" onclick={run(() => (risk = true))}>Risk and license</button>
    <button role="menuitem" onclick={run(leave)}>Sign out</button>
  </div>{/if}
</div>
{#if risk}<RiskDialog {user} again onDone={() => (risk = false)} />{/if}

<style>
  .um { position: relative; margin-left: 10px; }
  .me { border: 0; white-space: nowrap; font: inherit; font-size: 12px; cursor: pointer; }
  :global(.ev-root.phone) .me { max-width: 34vw; overflow: hidden; text-overflow: ellipsis; height: 34px; }
  :global(.ev-root.phone) .umenu > * { padding: 12px 10px; }
  .me:hover { color: var(--text); }
  .umenu { position: absolute; right: 0; top: 34px; min-width: 190px; background: var(--panel); border: 1px solid var(--line); border-radius: var(--r); box-shadow: 0 12px 40px var(--shadow); padding: 4px; z-index: 50; }
  .umenu > * { display: block; box-sizing: border-box; width: 100%; padding: 8px 10px; background: none; border: 0; border-radius: var(--r-sm); color: inherit; font: inherit; font-size: 13px; text-align: left; text-decoration: none; cursor: pointer; }
  .umenu > *:hover { background: var(--panel2); }
</style>
