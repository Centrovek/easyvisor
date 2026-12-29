<script lang="ts">
  // A hypervisor, VM or container as a tag: its status dot, its name, and what
  // the theme says a tag shows (DESIGN-STANDARDS, "Status dots" and "Tags").
  // Give the object itself, or a node name, or a VM ID; the state is looked up
  // live. `label` overrides the shown name; `id` adds the VM ID, 'adv' only with
  // advanced details; `bare` leaves out the box, inside something that has one.
  import { allGuests, type Res } from '../lib/cluster.svelte';
  import { statusOf, findObj } from '../lib/status';
  import { useTag } from '../lib/tags.svelte';
  import { pct } from '../lib/format';
  let { r, node, vmid, label, id = false, bare = false, plain = false }: { r?: Res; node?: string; vmid?: number | string; label?: string; id?: boolean | 'adv'; bare?: boolean; /** only the dot and the name */ plain?: boolean } = $props();
  const tag = useTag();
  const o = $derived(r ?? findObj({ node, vmid }));
  const isNode = $derived(o ? o.type === 'node' : vmid == null);
  const s = $derived(statusOf(o, tag.among));
  const name = $derived(label ?? (o ? (isNode ? o.node : o.name ?? String(o.vmid)) : node ?? String(vmid ?? '')));
  const look = $derived(isNode ? 'node' : s.dot === 'u' || s.dot === 'm' ? 'move' : o?.status === 'running' && s.dot !== 'x' ? 'run' : 'stop');
  const says = $derived(plain || !o ? [] : tag.says(isNode));
  const on = $derived(o?.status === (isNode ? 'online' : 'running'));
  const vmId = $derived(!isNode && o?.vmid != null && String(o.vmid) !== name ? o.vmid : null);
</script>

<span class="obj {look}" class:bare><span class="dot {s.dot}" title={s.text} aria-label={s.text}></span>{#if says.includes('icon')}<svg aria-hidden="true" viewBox="0 0 24 24"><path d={isNode ? 'M4 4h16v7H4zM4 13h16v7H4zM7 7.5h2M7 16.5h2' : 'M4 7l8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10'} /></svg>{/if}{#if says.includes('type')}<i class={o?.type === 'qemu' ? 'vm' : 'ct'}>{o?.type === 'qemu' ? 'VM' : 'CT'}</i>{/if}<span class="nm">{name}</span>
  {#if vmId != null && (id === true || says.includes('id'))}<small class="num">{vmId}</small>{:else if vmId != null && id === 'adv'}<small class="vid adv">{vmId}</small>{/if}
  {#if says.includes('node')}<small>on {o?.node}</small>{/if}
  {#if says.includes('count')}{@const n = (tag.among ?? allGuests()).filter((g) => g.node === o?.node && g !== o && !g.template).length}<small>{n === 1 ? '1 guest' : `${n} guests`}</small>{/if}
  {#if says.includes('cpu') && !o?.template}<small>{#if on}CPU {Math.round((o?.cpu ?? 0) * 100)}%{:else}off{/if}</small>{/if}
  {#if says.includes('mem') && on && o?.maxmem}<small>Mem {pct(o.mem ?? 0, o.maxmem)}%</small>{/if}
  {#if says.includes('tags')}{#each (o?.tags ?? '').split(/[;,]/).filter(Boolean) as t (t)}<small>#{t}</small>{/each}{/if}</span>

<style>
  .obj { display: inline-flex; align-items: center; gap: .4em; box-sizing: border-box; max-width: 100%; overflow: hidden; padding: 1px .6em 1px .5em; border: 1px solid transparent; border-radius: var(--tag-r); white-space: nowrap; vertical-align: middle; text-indent: 0; line-height: 1.45; font-weight: 400; }
  .run { background: var(--run-bg); color: var(--run-fg); }
  .move { background: var(--move-bg); color: var(--move-fg); }
  .stop { background: var(--stop-bg); color: var(--stop-fg); }
  .node { background: var(--panel2); color: var(--text); border-color: var(--line); }
  :global(h1) .nm { font-weight: 600; }
  .bare { background: none; border: 0; padding: 0; color: inherit; }
  .obj > .dot { margin-right: 0; }
  .nm { overflow: hidden; text-overflow: ellipsis; min-width: 2em; flex: 0 1 auto; }
  i { flex: none; font-style: normal; font-size: .72em; font-weight: 600; padding: 0 .5em; border-radius: var(--tag-r); }
  .vm { background: var(--vm-bg); color: var(--vm-fg); }
  .ct { background: var(--ct-bg); color: var(--ct-fg); }
  small { flex: 0 999 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: .86em; opacity: .8; color: inherit; }
  svg { flex: none; width: 1em; height: 1em; fill: none; stroke: currentColor; stroke-width: 2; }
</style>
