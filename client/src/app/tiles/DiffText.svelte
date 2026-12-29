<script lang="ts">
  // The lines a change adds and takes away.
  let { text }: { text: string } = $props();
  const kind = (l: string) => (/^(\+\+\+|---|@@)/.test(l) ? 'meta' : l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : '');
</script>

<pre>{#each text.replace(/\n$/, '').split('\n') as l, i (i)}<span class={kind(l)}>{l}{'\n'}</span>{/each}</pre>

<style>
  pre { margin: 0; max-height: 320px; overflow: auto; font: var(--fs-sm)/1.5 var(--font-mono); background: var(--bg); color: var(--text); border-radius: var(--cell-r); padding: 10px 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .add { color: var(--ok-text); }
  .del { color: var(--bad-text); }
  .meta { color: var(--mute); }
</style>
