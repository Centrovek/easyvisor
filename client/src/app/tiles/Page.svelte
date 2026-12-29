<script lang="ts">
  // A page made of tiles: where it is, its title, what it is for, its buttons,
  // tabs and filters that several tiles share, then the tiles.
  import type { Snippet } from 'svelte';
  import Tiles from './Tiles.svelte';
  import Buttons from './Buttons.svelte';
  import CellView from './CellView.svelte';
  import Live from '../Live.svelte';
  import ShortTags from '../ShortTags.svelte';
  import Obj from '../Obj.svelte';
  import { nav } from '../router.svelte';
  import type { Btn, Cell } from './types';
  let { title, area = 'Datacenter', node, guest, crumb = [], sub, advanced = false, live = false, buttons = [], tabs = [], tab = $bindable(''), toggles = [], head, header, bar, children }: {
    title?: Cell; /** what it belongs to, when it is about no node or guest */ area?: string; /** the node the page is about; without one it is a Datacenter page */ node?: string; /** the guest it is about */ guest?: { kind: 'vm' | 'ct'; vmid: string }; /** pages in between, as [name, page] */ crumb?: [string, string][];
    sub?: Cell; advanced?: boolean; /** its data comes in by itself: says whether that still works */ live?: boolean; buttons?: (Btn | null | undefined | false | '')[];
    /** [id, name] */ tabs?: [string, string][]; tab?: string; toggles?: { label: string; on: boolean; set: (on: boolean) => void }[];
    /** more controls beside the buttons, such as a choice of what to add */ head?: Snippet; /** instead of the whole heading (guests have their own) */ header?: Snippet;
    /** filters that several tiles share */ bar?: Snippet; children: Snippet;
  } = $props();
</script>

<section class="view on">
  {#if header}{@render header()}{:else}
    <div class="crumb"><ShortTags>{#if guest}{guest.kind === 'vm' ? 'VMs' : 'Containers'} / <a class="of" href="#/{guest.kind}/{guest.vmid}" onclick={nav(`${guest.kind}/${guest.vmid}`)}><Obj vmid={guest.vmid} id="adv" /></a>{:else if node}Hypervisors / <a class="of" href="#/node/{node}" onclick={nav(`node/${node}`)}><Obj {node} /></a>{:else}{area}{/if}{#each crumb as [name, to] (to)}{' / '}<a href="#/{to}" onclick={nav(to)}>{name}</a>{/each}{#if title}{' / '}<CellView c={title} />{/if}</ShortTags></div>
    <div class="head"><h1><CellView c={title ?? { obj: { node } }} />{#if advanced}{' '}<span class="chip advchip">Advanced</span>{/if}</h1>
      <div class="hctl">{#each toggles as t (t.label)}<label class="sw"><input type="checkbox" checked={t.on} onchange={(e) => t.set(e.currentTarget.checked)} /><span></span>{t.label}</label>{/each}{@render head?.()}<Buttons list={buttons} /></div></div>
    {#if sub || live}<div class="sub"><CellView c={sub} />{#if live}{sub ? ' · ' : ''}<Live />{/if}</div>{/if}
  {/if}
  {#if tabs.length}<div class="ptabs" role="tablist">{#each tabs as [id, name] (id)}<button role="tab" aria-selected={tab === id} class:on={tab === id} onclick={() => (tab = id)}>{name}</button>{/each}</div>{/if}
  {#if bar}<div class="pbar">{@render bar()}</div>{/if}
  <Tiles>{@render children()}</Tiles>
</section>

<style>
  .of { color: inherit; }
  .head { margin-bottom: 14px; }
  .crumb :global(.tic) { display: none; }
  .sub { margin-top: -10px; }
  .hctl { display: flex; align-items: center; gap: 6px; }
  .ptabs button { background: none; border: 0; border-bottom: 2px solid transparent; padding: 8px 12px; color: var(--mute); font: inherit; white-space: nowrap; cursor: pointer; }
  .ptabs button.on { color: var(--text); border-color: var(--acc); }
  .pbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
  .pbar :global(:is(input:not([type=checkbox]), select)), .hctl :global(select) { height: 28px; box-sizing: border-box; max-width: 100%; background: var(--panel2); border: 1px solid var(--line); color: var(--text); border-radius: var(--r-sm); font: inherit; font-size: var(--fs-sm); padding: 0 8px; }
  .hctl { flex-wrap: wrap; }
</style>
