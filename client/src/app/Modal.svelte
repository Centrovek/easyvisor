<script module lang="ts">
  /** The open dialogs, the newest (on top) last. Only that one answers Escape. */
  const open: object[] = [];
</script>

<script lang="ts">
  // The frame every dialog is shown in (docs/DESIGN-STANDARDS.md, Dialogs):
  // title and × on top, what scrolls in the middle, an error and the buttons
  // at the bottom. It opens on top of whatever is open, keeps the keyboard
  // inside, and gives the focus back when it closes. Its styles are in
  // dialog.css, with the d- classes for what goes inside.
  import Named from './Named.svelte';
  import { onMount, tick, untrack, type Snippet } from 'svelte';
  import { ask } from '../lib/confirm.svelte';
  import { explain } from '../lib/rights';

  let { title, about, heading, picture, sub, size = 'm', onclose, onsubmit, locked = false, guard = false, touched = $bindable(false), step, error = '', status, cover = false, children, left, actions }: {
    title: string;
    /** The name of the node or guest it is about. */
    about?: string;
    /** Shown instead of the title, when that holds more than text. */
    heading?: Snippet;
    /** An image left of the title. */
    picture?: string;
    /** The small line under the title. */
    sub?: string | Snippet;
    /** s: questions, m: forms, l: logs, tables and long lists. */
    size?: 's' | 'm' | 'l';
    onclose: () => void;
    /** Makes it a form: Enter in a field and the button of type submit call this. */
    onsubmit?: () => void;
    /** Can't be closed now with ×, Escape or a click outside. */
    locked?: boolean;
    /** Asks before those three throw away what was typed or ticked. */
    guard?: boolean;
    /** Something was typed or ticked. Set it too when a button changes a value. */
    touched?: boolean;
    /** Which step it is at: a new one starts at the top, untouched. */
    step?: unknown;
    error?: string;
    /** What it is doing now, on a line of its own above the buttons. The line keeps its room when this is empty; leave it out for none. */
    status?: string;
    /** Hides the page behind it. */
    cover?: boolean;
    children: Snippet;
    /** Left of the buttons: a note, or actions that don't end the dialog. */
    left?: Snippet;
    /** Cancel or Close first, the main button last. */
    actions: Snippet;
  } = $props();

  const id = $props.id();
  const me = {};
  let el: HTMLDialogElement;
  let body = $state<HTMLElement>();
  let foot = $state<HTMLElement>();
  let gone = false;
  let pressed = false; // the mouse went down outside, not inside while selecting text
  const no = $derived(error ? explain(error) : null);

  function focus() {
    if (gone || open.at(-1) !== me) return;
    const pick = el.querySelector<HTMLElement>('[data-focus]')
      ?? body?.querySelector<HTMLElement>('input:not([type=file], :disabled), select:not(:disabled), textarea:not(:disabled)')
      // not when it can't be closed: a second Enter would throw away a secret that was just shown
      ?? (locked ? null : [...(foot?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])].at(-1));
    (pick ?? el).focus();
  }

  onMount(() => {
    const before = (el.getRootNode() as Document | ShadowRoot).activeElement as HTMLElement | null;
    el.showModal();
    open.push(me);
    focus();
    return () => {
      gone = true;
      open.splice(open.indexOf(me), 1);
      if (el.open) el.close();
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  });

  let at = untrack(() => step);
  $effect(() => {
    if (step === at) return;
    at = step;
    touched = false;
    tick().then(() => { if (gone) return; body?.scrollTo(0, 0); focus(); });
  });

  async function leave() {
    if (locked) return;
    if (guard && touched && !(await ask({ level: 'quick', title: 'Close without saving?', body: 'What you entered here will be lost.', ok: 'Discard', cancel: 'Keep editing', stay: true, danger: true }))) return;
    if (!gone && !locked) onclose();
  }
  function key(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || open.at(-1) !== me) return;
    e.preventDefault();
    leave();
  }
  function change(e: Event) {
    if ((e.target as HTMLInputElement).type !== 'search') touched = true;
  }
  // A file field sends a cancel of its own, so these look at where it came from.
  const cancelled = (e: Event) => { if (e.target === el) { e.preventDefault(); leave(); } };
  // Browsers close a dialog on a second Back or Escape, whatever the page says.
  const closed = (e: Event) => { if (e.target === el && !gone) { el.showModal(); leave(); } };
</script>

<svelte:window onkeydown={key} />

{#snippet inside()}
  <header>
    {#if picture}<img class="ev-dlg-pic" src={picture} alt="" />{/if}
    <div class="ev-dlg-title"><h2 id="{id}-t">{#if heading}{@render heading()}{:else}<Named text={title} {about} />{/if}</h2>
      {#if typeof sub === 'string'}{#if sub}<small><Named text={sub} /></small>{/if}{:else if sub}<small>{@render sub()}</small>{/if}</div>
    {#if !cover}<button type="button" class="ev-dlg-x" aria-label="Close" title="Close" disabled={locked} onclick={leave}>×</button>{/if}
  </header>
  <div class="ev-dlg-body" bind:this={body}>{@render children()}</div>
  {#if error}<div class="ev-dlg-err" role="alert">{no?.text ?? error}{#if no}<small>{no.raw}</small>{/if}</div>{/if}
  {#if status !== undefined}<div class="ev-dlg-status" role="status" title={status}>{status}</div>{/if}
  <footer bind:this={foot}>{#if left}<div class="ev-dlg-left">{@render left()}</div>{/if}{@render actions()}</footer>
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={el} class="ev-dlg" class:cover aria-labelledby="{id}-t" tabindex="-1" oncancel={cancelled} onclose={closed}
  onpointerdown={(e) => (pressed = e.target === el)} onclick={(e) => { if (pressed && e.target === el) leave(); }}>
  {#if onsubmit}<form class="ev-dlg-box {size}" novalidate onsubmit={(e) => { e.preventDefault(); onsubmit(); }} oninput={change} onchange={change}>{@render inside()}</form>
  {:else}<div class="ev-dlg-box {size}" oninput={change} onchange={change}>{@render inside()}</div>{/if}
</dialog>
