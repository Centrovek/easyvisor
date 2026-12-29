<script lang="ts">
  import { pictureTone, type Tone } from '../../lib/picturetone';
  // The picture of an app or script; its letters when there is none, or it didn't load.
  let { src, name, big = false }: { /** one address, or several to try in turn */ src?: string | string[]; name: string; big?: boolean } = $props();
  const all = $derived([src ?? []].flat().filter(Boolean).join('\n'));
  let bad = $state({ all: '', n: 0 });
  const n = $derived(bad.all === all ? bad.n : 0);
  const now = $derived(all.split('\n')[n]);
  let tone = $state<{ src: string; is: Tone }>({ src: '', is: '' });
  // System pictures (data:) bring a background of their own.
  const look = (src: string) => { if (!src.startsWith('data:')) void pictureTone(src).then((is) => (tone = { src, is })); };
  const is = $derived(tone.src === now ? tone.is : '');
  const hue = $derived([...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0));
</script>

{#if now}<img class="tic" class:big class:dark={is === 'dark'} class:light={is === 'light'} src={now} alt="" loading="lazy" referrerpolicy="no-referrer" onload={() => look(now)} onerror={() => (bad = { all, n: n + 1 })} />
{:else}<span class="tic l" class:big aria-hidden="true" style="background:hsl({hue} 45% 32%)">{name.replace(/[^\p{L}\d]/gu, '').slice(0, 2)}</span>{/if}

<style>
  .tic { display: inline-grid; place-items: center; width: 22px; height: 22px; margin-right: 8px; vertical-align: middle; border-radius: var(--cell-r); object-fit: contain; flex: none; }
  /* An outline for every logo. One that is all dark or all light also gets the text colour behind it,
     but only in themes where that colour is its opposite: the text always stands out from the background. */
  img { filter: drop-shadow(0 0 1px var(--mute)); }
  .dark { background: oklab(from var(--text) l a b / clamp(0, (l - 0.6) * 100, 1)); }
  .light { background: oklab(from var(--text) l a b / clamp(0, (0.6 - l) * 100, 1)); }
  .dark, .light { box-sizing: border-box; padding: 2px; }
  .tic.big { width: 34px; height: 34px; margin: 0; }
  .l { font-size: 10px; font-weight: 600; color: var(--on-fill); }
  .l.big { font-size: var(--fs-sm); }
</style>
