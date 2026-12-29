<script lang="ts">
  // The VM Console and container Shell pages: the stock console inline,
  // connected only while this page is on screen, so no hidden sessions pile
  // up. Open in dock starts a separate session in the dock.
  import { CustomTile, NoticeTile, Page } from '../../tiles';
  import { need } from '../../../lib/rights.svelte';
  import { write } from '../../../lib/api';
  import { guestOf, type Kind } from '../../../lib/guest.svelte';
  import { consoleUrl, openConsole } from '../../../lib/consoles.svelte';
  import { inApp } from '../../../lib/inapp';
  import { ask } from '../../../lib/confirm.svelte';

  let { kind, vmid }: { kind: Kind; vmid: string } = $props();
  const g = $derived(guestOf(kind, vmid));
  const ckind = $derived(kind === 'vm' ? 'kvm' : 'lxc');
  const url = $derived(g ? consoleUrl({ kind: ckind, node: g.node!, vmid: g.vmid, label: g.name ?? vmid }) : '');
  const no = $derived(need('VM.Console', `/vms/${vmid}`));
  let ended = $state(false);

  function onMessage(e: MessageEvent) {
    if (e.origin === location.origin && e.data?.type === 'easyvisor-console-closed' && e.data.opened) {
      const f = document.querySelector<HTMLIFrameElement>('#guest-console');
      if (f && f.contentWindow === e.source) ended = true;
    }
  }
  async function ctrlAltDel() {
    if (!g || !(await ask({ level: 'quick', title: 'Send Ctrl+Alt+Del?', body: 'Most systems restart or show a menu when they get it.', ok: 'Send' }))) return;
    try { await write('PUT', `/nodes/${g.node}/qemu/${g.vmid}/sendkey`, { key: 'ctrl-alt-delete' }); }
    catch (err) { ask({ level: 'block', title: 'That failed', body: (err as Error).message }); }
  }
</script>

<svelte:window onmessage={onMessage} />

<Page title={kind === 'vm' ? 'Console' : 'Shell'} guest={{ kind, vmid }} buttons={[
    kind === 'vm' && { label: 'Send Ctrl+Alt+Del', run: ctrlAltDel, no, off: !g || g.status !== 'running' },
    kind === 'vm' && !inApp && { label: 'Pop out', run: () => window.open(url, '_blank', 'width=1024,height=768'), no, off: !url },
    { label: 'Open in dock', run: () => g && openConsole({ kind: ckind, node: g.node!, vmid: g.vmid, label: g.name }), no, off: !g, look: 'main' }]}>
  {#if !g}<CustomTile loading />
  {:else if no}<NoticeTile title={kind === 'vm' ? 'You may not open this console' : 'You may not open this shell'} text={no} />
  {:else if g.status !== 'running'}<NoticeTile title={[{ obj: { r: g } }, 'is stopped']} text={kind === 'vm' ? 'Start it to open its console.' : 'Start it to open its shell.'} />
  {:else if ended}<NoticeTile title="Session ended" buttons={[{ label: 'Reconnect', run: () => (ended = false) }]} />
  {:else}
    <!-- custom: the console tile waits for "Connect"; this page is only for the console, so it connects by itself -->
    <CustomTile><iframe id="guest-console" title="{g.name} console" src={url} allow="clipboard-read; clipboard-write"></iframe></CustomTile>
  {/if}
</Page>

<style>
  iframe { display: block; width: 100%; height: min(70vh, 560px); border: 0; border-radius: var(--cell-r); background: var(--term-bg); }
</style>
