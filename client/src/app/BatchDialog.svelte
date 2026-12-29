<script lang="ts">
  // How far an action on several ticked rows is (lib/batch.svelte.ts). It
  // covers the page, so nothing else can ask a question meanwhile.
  import Modal from './Modal.svelte';
  import { batch } from '../lib/batch.svelte';
</script>

{#if batch.now}
  <Modal title={batch.now.title} size="s" locked onclose={() => {}} status={batch.now.status}>
    <p>{batch.stopping ? 'Stopping after this one.' : 'One after another. Keep this page open.'}</p>
    {#snippet actions()}<button type="button" class="btn g" disabled={!batch.now?.going || batch.stopping} onclick={() => (batch.stopping = true)}>Stop after this one</button>{/snippet}
  </Modal>
{/if}
