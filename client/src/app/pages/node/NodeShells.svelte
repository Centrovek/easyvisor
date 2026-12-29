<script lang="ts">
  // The node's shells: the ones open in the dock, and the ones the agent keeps
  // after their window closed.
  import { ListTile, Page } from '../../tiles';
  import { need } from '../../../lib/rights.svelte';
  import { dock, openConsole, select, removeConsole } from '../../../lib/consoles.svelte';
  import { isOff, nodes } from '../../../lib/cluster.svelte';
  import { ask } from '../../../lib/confirm.svelte';
  import { ago } from '../../../lib/format';
  import { actionsOn, agentDo, canStartAgent, startAgent } from '../../../lib/agent.svelte';
  import { askServer } from '../../../lib/server.svelte';
  import { askInstall } from '../../../lib/agentask';
  import { keptState, nodeKeeps, type KeptShell } from '../../../lib/keep';

  let { node }: { node: string } = $props();
  const mine = $derived(dock.open.filter((c) => c.kind === 'shell' && c.node === node));
  const online = $derived(!isOff(nodes().find((n) => n.node === node)));

  /** Null until the agent was asked. */
  let kept = $state<KeptShell[] | null>(null);
  let busy = $state(false);
  const others = $derived((kept ?? []).filter((s) => !mine.some((c) => c.keep?.id === s.id)));

  async function look() {
    busy = true;
    try { if (await startAgent(node, askInstall(node, 'look'))) kept = await agentDo<KeptShell[]>(node, 'shells'); }
    catch (e) { ask({ level: 'block', title: "Couldn't list the shells", body: (e as Error).message }); }
    busy = false;
  }
  // Starting an agent for the list takes a moment, so it only loads by itself where one runs or the web server can do it.
  const there = $derived(canStartAgent() && actionsOn(node).includes('shells'));
  $effect(() => { void askServer(); });
  $effect(() => {
    const n = node;
    kept = null;
    if (!there) return;
    const load = () => agentDo<KeptShell[]>(n, 'shells').then((r) => { if (n === node) kept = r; }, () => {});
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  });

  function reopen(s: KeptShell) {
    openConsole({ kind: 'shell', node, keep: { id: s.id, secs: s.secs, wait: !!s.wait } });
    kept = (kept ?? []).filter((x) => x.id !== s.id);
  }
  async function end(s: KeptShell) {
    if (!(await ask({ level: 'quick', title: 'End this shell?', ok: 'End it', danger: !!s.tasks.length, body: s.tasks.length ? `Still running in it: ${s.tasks.join(', ')}. That stops too.` : 'Nothing is running in it.' }))) return;
    try { await agentDo(node, 'end_shell', { shell: s.id }); kept = await agentDo<KeptShell[]>(node, 'shells'); }
    catch (e) { ask({ level: 'block', title: "Couldn't end it", body: (e as Error).message }); }
  }
</script>

<Page title="Shells" {node} buttons={[{ label: '＞_ New shell', run: () => openConsole({ kind: 'shell', node }), no: need('Sys.Console', `/nodes/${node}`), off: !online, look: 'main' }]}
  sub={nodeKeeps(node) ? 'Shells open in the dock below. They stay for a while after you close them. Right-click a shell’s tab to choose how long.' : 'Shells open in the dock below. They end when you close them. To keep one, right-click its tab and pick a time under “After closing”.'}>
  <ListTile title="Open in the dock" many={[{ label: 'Close', run: (c) => removeConsole(c.id) }]} pick={false} rows={mine} key={(c) => c.id} sort="given" onRow={(c) => select(c.id)} cols={[{ label: 'Shell', get: (c) => `＞_ ${c.label}` }]} acts={(c) => ({ label: c.label, extra: [['✕', 'Close', () => removeConsole(c.id)]] })}
    empty={{ title: 'No shells open', text: 'Open one with New shell; it appears in the dock.' }} />
  {#if canStartAgent()}
    <ListTile title="Kept on the node" many={[{ label: 'End', look: 'bad', run: end }]} pick={false} rows={kept === null ? [] : others} key={(s) => s.id} sort={[0, -1]} cols={[
      { label: 'Started', get: (s) => ago(s.started, s.now), sort: (s) => s.started },
      { label: 'Running in it', get: (s) => s.tasks.join(', ') || 'nothing' },
      { label: 'State', get: (s) => keptState(s) },
      { label: 'Do', get: (s) => ({ text: s.closed === null ? 'Move here' : 'Open', run: () => reopen(s) }) },
    ]} acts={(s) => ({ label: 'shell', extra: [['✕', 'End it…', () => end(s)]] })}
      empty={kept === null ? { title: 'Not looked yet', text: 'Shells you closed, or left open in another browser, may still be running.', buttons: [{ label: busy ? 'Looking…' : 'Look for them', run: look, off: !online || busy }] } : { title: 'There are no others' }} />
  {/if}
</Page>
