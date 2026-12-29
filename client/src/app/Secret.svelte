<script lang="ts">
  // Something shown only once (an API token's secret, recovery keys), with a button to copy it.
  import { copyText } from './tiles/copy';

  let { text }: { text: string } = $props();
  let box = $state<HTMLElement>();
  let copied = $state<boolean | null>(null);
  const copy = async () => { copied = await copyText(text, box); };
</script>

<code class="d-code secret" bind:this={box}>{text}</code>
<div class="line"><button type="button" class="btn g" onclick={copy}>Copy</button>
  <span role="status" class={copied ? 'd-good' : 'd-mute'}>{copied === null ? '' : copied ? 'Copied' : 'The browser didn\'t allow copying. The text is selected; press Ctrl+C.'}</span></div>

<style>
  .line { display: flex; align-items: center; gap: 10px; font-size: var(--fs-sm); }
  .btn { font-size: var(--fs); }
</style>
