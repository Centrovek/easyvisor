<script lang="ts">
  // Name, status line and the action buttons at the top of a guest's overview.
  import { lock, need } from '../../../lib/rights.svelte';
  import ShortTags from '../../ShortTags.svelte';
  import Obj from '../../Obj.svelte';
  import Live from '../../Live.svelte';
  import { guestOf, type Kind } from '../../../lib/guest.svelte';
  import { duration } from '../../../lib/format';
  import { powerState, POWER_TEXT } from '../../../lib/power';
  import PowerButtons from './PowerButtons.svelte';
  import { openConsole } from '../../../lib/consoles.svelte';

  let { kind, vmid, extra = '' }: { kind: Kind; vmid: string; extra?: string } = $props();

  const g = $derived(guestOf(kind, vmid));
  const state = $derived(powerState(g));
  const run = $derived(state === 'on' || state === 'paused');
</script>

<div class="crumb"><ShortTags>{kind === 'vm' ? 'VMs' : 'Containers'} / <Obj vmid={vmid} label={g?.name ?? String(vmid)} id="adv" /></ShortTags></div>
  <div class="head">
    <div>
      <h1><Obj vmid={vmid} label={g?.name ?? String(vmid)} id="adv" /></h1>
      <div class="sub">{#if g}{g.status === 'unknown' ? 'State unknown' : POWER_TEXT[state]} on <Obj node={g.node} />{:else}Not found on this cluster{/if}{g?.hastate ? ' · HA managed' : ''}{run ? ' · up ' + duration(g?.uptime) : ''}{extra ? ' · ' + extra : ''}
        {#each String(g?.tags ?? '').split(/[;,]/).filter(Boolean) as t (t)}<span class="chip">{t}</span>{/each}
        · <Live /></div>
    </div>
    {#if g}
      <div>
        {#if run && !g.template}
          <button class="btn g" {...lock(need('VM.Console', `/vms/${vmid}`))} onclick={() => g && openConsole({ kind: kind === 'vm' ? 'kvm' : 'lxc', node: g.node!, vmid: g.vmid, label: g.name })}>{kind === 'vm' ? 'Console' : '＞_ Shell'}</button>
        {/if}
        {#key g.id}<PowerButtons {kind} {g} />{/key}
      </div>
    {/if}
  </div>
