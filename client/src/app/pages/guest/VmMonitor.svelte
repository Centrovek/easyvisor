<script lang="ts">
  // The QEMU monitor: a command prompt to the process that runs the VM.
  import { need } from '../../../lib/rights.svelte';
  import { plain } from '../../../lib/rights';
  import { CustomTile, NoticeTile, Page } from '../../tiles';
  import { write } from '../../../lib/api';
  import { guestOf } from '../../../lib/guest.svelte';
  import { powerState } from '../../../lib/power';
  import { ask } from '../../../lib/confirm.svelte';
  import { monitorRisk } from '../../../lib/nodeopts';

  let { vmid }: { vmid: string } = $props();
  const g = $derived(guestOf('vm', vmid));
  const on = $derived(['on', 'paused'].includes(powerState(g)));
  const no = $derived(need('Sys.Modify|Sys.Audit', `/vms/${vmid}`));
  let out = $state<{ cmd: string; text: string; bad?: boolean }[]>([]);
  let cmd = $state('');
  let busy = $state(false);
  let at = 0; // place in the history of typed commands
  let box = $state<HTMLElement>();
  let input = $state<HTMLInputElement>();

  async function run(c: string) {
    c = c.trim();
    if (!c || busy || !g) return;
    const risk = monitorRisk(c);
    if (risk && !(await ask({ level: 'quick', title: `Run “${c}” on ${g.name ?? vmid}?`, body: risk, ok: 'Run', danger: true }))) return;
    busy = true;
    const e = { cmd: c, text: '', bad: false };
    try { e.text = String((await write('POST', `/nodes/${g.node}/qemu/${vmid}/monitor`, { command: c })) ?? '').replace(/\r/g, '').trimEnd(); }
    catch (x) { e.text = plain(x); e.bad = true; }
    out = [...out, e].slice(-200);
    cmd = ''; at = out.length; busy = false;
    setTimeout(() => { box?.scrollTo(0, box.scrollHeight); input?.focus(); }, 0);
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); run(cmd); } // or this same Enter would answer the question run() asks
    else if (e.key === 'ArrowUp' && at > 0) { e.preventDefault(); cmd = out[--at].cmd; }
    else if (e.key === 'ArrowDown' && at < out.length) { e.preventDefault(); cmd = out[++at]?.cmd ?? ''; }
  }
</script>

<Page title="Monitor" guest={{ kind: 'vm', vmid }} sub="Commands for QEMU, the program that runs this VM. Meant for finding faults: changes made here bypass Proxmox and are gone after a restart.">
  {#if !g}<CustomTile loading />
  {:else if no}<NoticeTile title="You may not use the monitor" text={no} />
  {:else if !on}<NoticeTile title={[{ obj: { r: g } }, 'is stopped']} text="The monitor only works while the VM runs." />
  {:else}
    <!-- custom: a command prompt, not a session the console tile could show -->
    <CustomTile>
      <div class="quick">{#each ['info status', 'info block', 'info network', 'info cpus', 'help'] as c (c)}<button class="chip" disabled={busy} onclick={() => run(c)}>{c}</button>{/each}</div>
      <div class="mon" bind:this={box} role="log">
        {#each out as o, i (i)}<div><b>qm&gt; {o.cmd}</b><pre class:bad={o.bad}>{o.text}</pre></div>{:else}<div class="hint">Type help for the list of commands.</div>{/each}
        <div class="line"><span>qm&gt;</span><input bind:this={input} bind:value={cmd} onkeydown={key} readonly={busy} aria-label="Monitor command" autocomplete="off" autocapitalize="off" spellcheck="false" /></div>
      </div>
    </CustomTile>
  {/if}
</Page>

<style>
  .quick { margin-bottom: 10px; }
  .quick button { border: 0; color: var(--text); font: inherit; font-size: var(--fs-sm); padding: 4px 12px; cursor: pointer; }
  .mon { background: var(--bg); border-radius: var(--cell-r); padding: 12px; font: 12px/1.5 var(--font-mono); height: min(60vh, 520px); overflow: auto; }
  .mon pre { margin: 0 0 10px; font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; }
  .mon pre.bad { color: var(--bad-text); }
  .hint { color: var(--mute); margin-bottom: 8px; }
  .line { display: flex; gap: 8px; }
  .line input { flex: 1; background: none; border: 0; outline: 0; color: var(--text); font: inherit; padding: 0; min-width: 0; }
</style>
