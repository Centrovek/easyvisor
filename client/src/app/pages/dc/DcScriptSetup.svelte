<script lang="ts">
  // Everything to know and choose about community scripts, in one place
  //. None runs until this page has been accepted.
  import { Page, CustomTile, FactsTile, NoticeTile } from '../../tiles';
  import { go } from '../../router.svelte';
  import { canStartAgent } from '../../../lib/agent.svelte';
  import { accept, accepted, editSetup, setup, withdraw } from '../../../lib/scriptsetup.svelte';

  let read = $state(false);
  const first = 'the first one that fits';
</script>

<Page title="Settings" crumb={[['Community scripts', 'scripts']]} sub="What to know before running one, and what the install form starts with.">
  {#if accepted()}<NoticeTile kind="ok" title="Accepted" text={`On ${new Date(setup.at).toLocaleString()}, in this browser.`} buttons={[{ label: 'Browse scripts', look: 'main', run: () => go('scripts') }, { label: 'Take it back', run: withdraw }]} />{/if}
  <!-- a custom tile: a text to read with a tick box under it, which no other type has -->
  <CustomTile title="Before you run one">
    <ul>
      <li><b>They aren't from Proxmox or Easyvisor.</b> Volunteers of the community-scripts project write them, under the MIT licence, without a guarantee. Ask them about problems with a script, not Proxmox.</li>
      <li><b>They run as root on the node.</b> A script can change anything there, and in every guest on it. Each script's page links to its source, so you can read it first.</li>
      <li><b>They download more while they run:</b> packages, and the app itself from its makers. Easyvisor runs one fixed version of the script and of the code the scripts share, but can't fix or check the rest.</li>
      <li><b>A new container has what the script chose.</b> Some open web pages without a password, or with one that everybody knows. Look at the script's page and change such passwords first.</li>
      <li><b>An update can break the app.</b> Easyvisor doesn't make a backup or a snapshot before it.</li>
      <li><b>Your browser reads the list from GitHub,</b> and the logos from jsDelivr. Both see your address and what you open.</li>
    </ul>
    {#if !accepted()}
      <label><input type="checkbox" bind:checked={read} /> I have read this and want to run community scripts</label>
      <button class="btn" disabled={!read} onclick={accept}>Accept</button>
    {/if}
  </CustomTile>
  <FactsTile title="Defaults" onEdit={editSetup} facts={[
    { label: 'Disk storage', val: setup.storage, def: first },
    { label: 'Template storage', val: setup.templates, def: first },
    { label: 'Network', val: setup.bridge, def: first },
    { label: 'SSH public key', val: setup.keys ? 'set' : '', def: 'none' },
    { label: 'How to run', val: setup.how === 'task' ? 'as a Proxmox task' : 'in a shell', help: canStartAgent() ? undefined : 'A task needs root@pam, so you get a shell' },
    { label: "Statistics to the scripts' makers", val: setup.stats === 'yes' ? 'sent' : 'not sent' },
  ]} />
</Page>

<style>
  ul { margin: 0 0 14px; padding-left: 18px; }
  li { margin: 0 0 8px; color: var(--mute); }
  li b { color: var(--text); font-weight: 600; }
  label { display: flex; gap: 8px; align-items: center; margin-bottom: 10px; }
</style>
