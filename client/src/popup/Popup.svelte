<script lang="ts">
  // The toolbar menu: connect to the Proxmox VE server in the current tab, and
  // list or disconnect connected servers. See src/lib/connect.ts.
  import icon from '../app/icons/plain.svg';
  import { assess, probePage, requestAccess, addSite, removeSite, loadSites, AGENT_PORT, type Probe, type Verdict, type Site } from '../lib/connect';

  let tab = $state<chrome.tabs.Tab | null>(null);
  let probe = $state<Probe | null>(null);
  let verdict = $state<Verdict | null>(null);
  let sites = $state<Record<string, Site>>({});
  let busy = $state(false);
  let error = $state('');
  let note = $state('');

  const origin = $derived(tab?.url && /^https?:/.test(tab.url) ? new URL(tab.url).origin : null);
  const known = $derived(origin ? sites[origin] : undefined);
  const modeText = (m: string) => (m === 'client' ? 'Client only (no agent found)' : m === 'enhanced' ? 'Enhanced (agent running)' : 'Replacement (Easyvisor server)');

  async function check() {
    error = '';
    note = '';
    verdict = null;
    probe = null;
    if (!tab?.id || !origin) {
      error = 'Open a Proxmox VE server in this tab first.';
      return;
    }
    busy = true;
    try {
      const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: probePage, args: [AGENT_PORT] });
      probe = res.result as Probe;
      verdict = assess(probe);
    } catch (e) {
      error = "Easyvisor couldn't look at this page. Reload it and try again.";
    } finally {
      busy = false;
    }
  }

  // Straight from the click, so Chrome shows its permission prompt.
  async function connect() {
    if (!probe || !verdict?.ok) return;
    busy = true;
    error = '';
    try {
      const granted = await requestAccess(probe.origin, probe.hostname);
      if (!granted) {
        error = 'Access was not allowed, so this server was not added.';
        return;
      }
      await addSite(probe, verdict);
      sites = await loadSites();
      note = 'Connected. Reloading the page with Easyvisor…';
      if (tab?.id) chrome.tabs.reload(tab.id);
    } catch (e) {
      error = 'Connecting failed: ' + (e as Error).message;
    } finally {
      busy = false;
    }
  }

  async function disconnect(s: Site) {
    await removeSite(s);
    sites = await loadSites();
    note = `Disconnected from ${s.hostname}.`;
    if (tab?.id && s.origin === origin) chrome.tabs.reload(tab.id);
  }

  $effect(() => {
    (async () => {
      sites = await loadSites();
      [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (origin && !sites[origin]) check();
    })();
  });
</script>

<main>
  <header><img src={icon} alt="" /><b>Easyvisor</b></header>

  {#if origin && known}
    <section>
      <h2>Connected to {known.hostname}</h2>
      <p class="row"><span>Mode</span><span>{modeText(known.mode)}{known.agentVersion ? ` · ${known.agentVersion}` : ''}</span></p>
      <p class="row"><span>Added</span><span>{new Date(known.addedAt).toLocaleDateString()} by {known.addedBy}</span></p>
      <div class="btns"><button class="g" onclick={check} disabled={busy}>Check again</button><button class="r" onclick={() => disconnect(known)}>Disconnect</button></div>
      {#if verdict?.ok && verdict.mode !== known.mode}<p class="note">Now found: {modeText(verdict.mode)}. <button class="link" onclick={connect}>Update</button></p>{/if}
    </section>
  {:else if origin}
    <section>
      <h2>Connect to this server</h2>
      <p class="mute">{origin}</p>
      {#if busy}
        <p>Checking…</p>
      {:else if verdict && !verdict.ok}
        <ul class="checks">
          <li class={verdict.step === 'https' ? 'b' : 'ok'}>Uses HTTPS</li>
          {#if verdict.step !== 'https'}<li class={verdict.step === 'proxmox' ? 'b' : 'ok'}>Is a Proxmox VE server</li>{/if}
          {#if verdict.step === 'login'}<li class="b">You're signed in</li>{/if}
        </ul>
        <p class="err">{verdict.message}</p>
        <div class="btns"><button class="g" onclick={check}>Check again</button></div>
      {:else if verdict?.ok}
        <ul class="checks">
          <li class="ok">Uses HTTPS</li>
          <li class="ok">Is a Proxmox VE server</li>
          <li class="ok">Signed in as {verdict.user}</li>
          <li class={verdict.mode === 'client' ? '' : 'ok'}>{modeText(verdict.mode)}</li>
        </ul>
        <p class="mute">Chrome will ask to let Easyvisor use this address{probe ? ` and port ${AGENT_PORT} on ${probe.hostname}` : ''}. Easyvisor stays off on every other site.</p>
        <div class="btns"><button onclick={connect}>Allow and connect</button></div>
      {/if}
    </section>
  {:else}
    <section><p class="mute">Open a Proxmox VE server in this tab, then choose Easyvisor to connect to it. Easyvisor stays off on every site you haven't connected.</p></section>
  {/if}

  {#if error}<p class="err">{error}</p>{/if}
  {#if note}<p class="note">{note}</p>{/if}

  {#if Object.keys(sites).length}
    <section>
      <h3>Connected servers</h3>
      {#each Object.values(sites) as s (s.origin)}
        <div class="site"><div><b>{s.hostname}</b><small>{modeText(s.mode)}</small></div><button class="link r" onclick={() => disconnect(s)}>Disconnect</button></div>
      {/each}
    </section>
  {/if}
</main>

<style>
  :global(body) { margin: 0; width: 340px; font: 13px/1.45 var(--font); background: var(--bg); color: var(--text); }
  main { padding: 12px 14px 14px; }
  header { display: flex; align-items: center; gap: 8px; font-size: 15px; margin-bottom: 10px; }
  header img { width: 18px; height: 18px; }
  section { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; margin-bottom: 10px; }
  h2 { font-size: 14px; margin: 0 0 4px; }
  h3 { font-size: 12px; margin: 0 0 6px; color: var(--mute); font-weight: 500; }
  p { margin: 6px 0; }
  .mute { color: var(--mute); }
  .err { color: var(--bad-text); }
  .note { color: var(--ok-text); }
  .row { display: flex; justify-content: space-between; gap: 10px; }
  .row span:first-child { color: var(--mute); }
  .checks { list-style: none; padding: 0; margin: 8px 0; }
  .checks li { padding: 2px 0 2px 20px; position: relative; color: var(--mute); }
  .checks li::before { content: '•'; position: absolute; left: 6px; }
  .checks li.ok { color: var(--text); }
  .checks li.ok::before { content: '✓'; color: var(--ok); left: 3px; }
  .checks li.b { color: var(--bad-text); }
  .checks li.b::before { content: '✗'; color: var(--bad); left: 3px; }
  .btns { display: flex; gap: 8px; margin-top: 8px; }
  button { font: inherit; border: 0; border-radius: 7px; padding: 6px 12px; background: var(--acc); color: #fff; cursor: pointer; }
  button.g { background: var(--panel2); color: var(--text); border: 1px solid var(--line); }
  button.r { background: var(--bad-bg); color: var(--bad-text); }
  button.link { background: none; padding: 0; color: var(--acc); }
  button.link.r { color: var(--bad-text); }
  button:disabled { opacity: 0.5; cursor: default; }
  .site { display: flex; justify-content: space-between; align-items: center; padding: 5px 0; border-top: 1px solid var(--line); }
  .site:first-of-type { border-top: 0; }
  .site small { display: block; color: var(--mute); }
</style>
