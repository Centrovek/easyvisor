<script lang="ts">
  // The power actions that fit the guest's state, Migrate, Clone and Destroy. Less common
  // ones sit in a More menu (lib/power.ts says which).
  import { lock, need, rootOnly } from '../../../lib/rights.svelte';
  import { guestAction, type Kind } from '../../../lib/guest.svelte';
  import type { GuestOp } from '../../../lib/confirm.svelte';
  import { nodes, type Res } from '../../../lib/cluster.svelte';
  import { openMigrate } from '../../../lib/migrate.svelte';
  import CloneButtons from './CloneButtons.svelte';
  import { powerState, powerOps, canRun } from '../../../lib/power';

  let { kind, g }: { kind: Kind; g: Res } = $props();

  const ops = $derived(g.template ? { main: [], more: [] } : powerOps(kind, powerState(g))); // a template can't run
  let busy = $state<GuestOp[]>([]);
  let open = $state(false);
  let box = $state<HTMLElement | null>(null);

  const LABEL: Record<GuestOp, string> = { start: 'Start', shutdown: 'Shut down', reboot: 'Restart', stop: 'Force stop', reset: 'Reset', pause: 'Pause', hibernate: 'Hibernate', resume: 'Resume', destroy: 'Destroy', unlock: 'Unlock' };
  const HINT: Partial<Record<GuestOp, string>> = { pause: 'freeze, keep in memory', hibernate: 'save to disk, turn off', reset: 'restart at once', stop: 'cut the power' };
  const label = (op: GuestOp) => LABEL[op] + (busy.includes(op) ? '…' : '');

  /** Why the user can't do it, or ''. */
  function why(op: GuestOp) {
    const need1 = (p: string) => need(p, `/vms/${g.vmid}`);
    if (op === 'unlock') return rootOnly();
    if (op === 'destroy') return need1('VM.Allocate');
    return need1('VM.PowerMgmt') || (op === 'hibernate' ? need1('VM.Config.Disk') : '');
  }

  async function act(op: GuestOp) {
    open = false;
    if (!canRun(op, busy)) return;
    busy = [...busy, op];
    try { await guestAction(op, kind, g); } finally { busy = busy.filter((x) => x !== op); }
  }
  // composedPath: inside the extension's shadow root, the event's target is only the host element.
  const outside = (e: Event) => { if (open && box && !e.composedPath().includes(box)) open = false; };
</script>

<svelte:window onclick={outside} onkeydown={(e) => { if (e.key === 'Escape') open = false; }} />

{#each ops.main as op (op)}<button class="btn g" {...lock(why(op), !canRun(op, busy))} onclick={() => act(op)}>{label(op)}</button>{' '}{/each}
{#if ops.more.length}
  <span class="more" bind:this={box}>
    <button class="btn g" aria-haspopup="true" aria-expanded={open} disabled={!ops.more.some((op) => canRun(op, busy))} onclick={() => (open = !open)}>More ▾</button>
    {#if open}
      <div class="pop">
        {#each ops.more as op (op)}
          <button {...lock(why(op), !canRun(op, busy))} class:bad={op === 'stop' || op === 'reset'} onclick={() => act(op)}>{label(op)}<small>{HINT[op]}</small></button>
        {/each}
      </div>
    {/if}
  </span>
{/if}
{#if nodes().length > 1}<button class="btn g" {...lock(need('VM.Migrate', `/vms/${g.vmid}`), !!busy.length)} onclick={() => openMigrate([g])}>Migrate…</button>{/if}
<CloneButtons {g} />
<button class="btn g" {...lock(why('destroy'), !canRun('destroy', busy))} style="color:var(--bad)" onclick={() => act('destroy')}>Destroy…</button>

<style>
  .more { position: relative; display: inline-block; }
  .pop { position: absolute; right: 0; top: calc(100% + 4px); z-index: 6; min-width: 250px; padding: 6px; background: var(--panel2); border: 1px solid var(--line); border-radius: var(--r); box-shadow: 0 10px 30px var(--shadow); }
  .pop button { display: flex; justify-content: space-between; gap: 16px; width: 100%; padding: 7px 9px; border: 0; border-radius: var(--r-sm); background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
  .pop button:hover:not(:disabled) { background: var(--hover); }
  .pop button:disabled { opacity: .5; cursor: default; }
  .pop .bad { color: var(--bad-text); }
  small { color: var(--mute); }
</style>
