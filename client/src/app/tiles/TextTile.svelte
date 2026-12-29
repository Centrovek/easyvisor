<script lang="ts">
  // Free text: notes in Markdown, or fixed-width text (`mono`) that can be
  // copied and saved as a file.
  import { saveText } from '../../lib/inapp';
  import Tile from './Tile.svelte';
  import Markdown from '../Markdown.svelte';
  import { copyText } from './copy';
  import type { Snippet } from 'svelte';
  import type { Look } from '../../lib/scriptnotes';
  import type { Btn, Cell, Empty, Frame } from './types';
  let { text, look, mono = false, plain = false, onEdit, no = '', copy = mono, file, actions, empty = { title: 'No notes yet', text: 'Notes are a good place for what this is for and how to restore it.' }, buttons = [], ...frame }: Frame & {
    text: string | null; /** the app, for the notes a community script wrote */ look?: Look; mono?: boolean; /** not Markdown: shown as it was typed */ plain?: boolean; onEdit?: () => void; /** why the user can't edit */ no?: string; copy?: boolean; /** the name to save it under; without one there is no Download */ file?: string; empty?: Empty; /** more controls in the header */ actions?: Snippet;
  } = $props();
  let said = $state<Cell>('');
  let box = $state<HTMLElement>();
  async function doCopy() {
    said = (await copyText(text ?? '', box)) ? 'Copied' : 'The browser didn\'t allow copying. The text is selected; press Ctrl+C.';
    setTimeout(() => (said = ''), 4000);
  }
  const save = () => saveText(file!, text ?? '');
  const all = $derived<(Btn | null | undefined | false | '')[]>([copy && !!text && { label: 'Copy', run: doCopy }, !!file && !!text && { label: 'Download', run: save }, ...buttons, onEdit && { label: 'Edit', run: onEdit, no }]);
</script>

<Tile {...frame} {actions} buttons={all} loading={text === null} empty={text !== null && !text.trim() ? empty : null} foot={[...(frame.foot ?? []), said]} kind="text">
  {#if mono}<pre bind:this={box}>{text}</pre>{:else if plain}<div class="plain" bind:this={box}>{text}</div>{:else}<div bind:this={box}><Markdown text={text ?? ''} {look} /></div>{/if}
</Tile>

<style>
  .plain { white-space: pre-wrap; overflow-wrap: anywhere; }
  pre { margin: 0; max-height: 60vh; overflow: auto; font: var(--fs-sm)/1.5 var(--font-mono); background: var(--bg); color: var(--text); border-radius: var(--cell-r); padding: 10px 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
