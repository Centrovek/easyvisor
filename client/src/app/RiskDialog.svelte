<script lang="ts">
  // The risk of using Easyvisor. Asked once per user and browser before any page
  // opens, and shown again from the user menu. The same text is in DISCLAIMER.md:
  // change both, and raise RISK in lib/risk.ts when it has to be read again.
  import Modal from './Modal.svelte';
  import { signOut } from '../lib/api';
  import { ICONS } from '../lib/appicon.svelte';
  import { acceptRisk, riskAccepted } from '../lib/risk';

  let { user, onDone, again = false }: { user: string; onDone: () => void; again?: boolean } = $props();
  let read = $state(false);
  const at = $derived(riskAccepted(user));

  function submit() {
    if (!again) {
      if (!read) return;
      acceptRisk(user);
    }
    onDone();
  }
</script>

<Modal title="Use Easyvisor at your own risk" picture={again ? undefined : ICONS.first} sub={again && at ? `Accepted on ${new Date(at).toLocaleString()}, in this browser.` : ''} cover={!again} locked={!again} onclose={onDone} onsubmit={submit}>
  <!-- the text has the focus, not the tick box: the browser would scroll down to that -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <ul tabindex="-1" data-focus>
    <li><b>It can do real damage.</b> Easyvisor makes changes with all the rights of your Proxmox VE account. A mistake or a fault can stop guests, erase disks and backups, or cut a node off from the network.</li>
    <li><b>You are responsible for what you do with it.</b> Keep backups that you have tested, and try it first on a system you can afford to lose.</li>
    <li><b>There is no warranty.</b> Easyvisor is provided as it is, without any promise that it works, is free of faults or suits your purpose.</li>
    <li><b>Nobody is liable for damage.</b> As far as the law allows, its authors and contributors don't answer for lost data, downtime, costs or any other damage from using it or not being able to use it.</li>
    <li><b>It isn't from Proxmox.</b> Easyvisor is an independent project, and Proxmox gives no support for it.</li>
  </ul>
  <p class="d-mute">The full terms are in sections 15 to 17 of the <a href="https://github.com/Centrovek/easyvisor/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">GNU Affero General Public License, version 3</a>.</p>
  {#if !again}<label class="ok"><input type="checkbox" bind:checked={read} /> I have read this and accept the risk of using Easyvisor</label>{/if}
  {#snippet actions()}
    {#if again}<button class="btn" type="submit">Close</button>
    {:else}<button class="btn g" type="button" onclick={signOut}>Sign out</button><button class="btn" type="submit" disabled={!read}>Accept and continue</button>{/if}
  {/snippet}
</Modal>

<style>
  ul { margin: 0 0 14px; padding-left: 18px; }
  ul:focus-visible { outline: 0; }
  li { margin: 0 0 8px; color: var(--mute); }
  li b { color: var(--text); font-weight: 600; }
  .ok { display: flex; gap: 8px; align-items: center; margin-top: 14px; }
</style>
