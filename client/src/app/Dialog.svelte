<script lang="ts">
  // The question every Easyvisor action asks through.
  // level: quick (Enter confirms), typed (type `name` to confirm), block (only Close).
  import Named from './Named.svelte';
  import Modal from './Modal.svelte';
  import { dialog, closeDialog } from '../lib/confirm.svelte';
  import { explain } from '../lib/rights';

  let typed = $state('');
  $effect(() => { if (dialog.current) typed = ''; });

  const d = $derived(dialog.current);
  /** A refusal by Proxmox, in plain words. */
  const refused = $derived(d?.level === 'block' && d.body ? explain(d.body) : null);
  const canGo = $derived(!!d && (d.level !== 'typed' || typed.trim() === d.name));
</script>

{#if d}{#key d}
  <Modal title={d.title} about={d.name} size={d.pre ? 'm' : 's'} onclose={() => closeDialog(false)} onsubmit={d.level === 'block' ? undefined : () => { if (canGo) closeDialog(true); }}>
    {#if refused}<p>{refused.text}<small>{refused.raw}</small></p>{:else if d.body}<p><Named text={d.body} /></p>{/if}
    {#if d.link}<p><a href={d.link.href} target="_blank" rel="noopener noreferrer">{d.link.label}</a></p>{/if}
    {#if d.pre}<pre class="d-code">{d.pre}</pre>{/if}
    {#if d.facts?.length}<ul class="d-facts">{#each d.facts as f, i (i)}<li class={f.k ?? ''}><Named text={explain(f.t)?.text ?? f.t} /></li>{/each}</ul>{/if}
    {#if d.level === 'typed'}
      <label class="d-fld"><span>Type <b>{d.name}</b> to confirm</span><input bind:value={typed} autocomplete="off" spellcheck="false" /></label>
    {/if}
    {#snippet actions()}
      <button type="button" class="btn {d.level === 'block' && !d.alt ? '' : 'g'}" data-focus={d.stay ? true : undefined} onclick={() => closeDialog(false)}>{d.level === 'block' ? 'Close' : d.cancel ?? 'Cancel'}</button>
      {#if d.alt}<button type="button" class="btn g" onclick={() => { const { run } = d.alt!; closeDialog(false); run(); }}>{d.alt.label}</button>{/if}
      {#if d.level !== 'block'}<button type="submit" class="btn {d.danger ? 'r' : ''}" disabled={!canGo}>{d.ok ?? 'Confirm'}</button>{/if}
    {/snippet}
  </Modal>
{/key}{/if}
