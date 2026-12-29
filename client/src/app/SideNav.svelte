<script lang="ts">
  // The side menu for the current context: the datacenter, a node, a VM or a
  // container. Entries without a page (pages.ts) are greyed out.
  import { said } from '../lib/lang';
  import ShortTags from './ShortTags.svelte';
  import Obj from './Obj.svelte';
  import { route, nav, parts } from './router.svelte';
  import { guest, nodes } from '../lib/cluster.svelte';
  import { PORTED } from './pages';
  import { mine, pathOf } from '../lib/mypages.svelte';
  import { newPage } from '../lib/mypageforms';
  import { phone } from '../lib/phone.svelte';

  // a picked page closes the menu, which covers it on a phone
  $effect(() => { void route.path; phone.menu = false; });

  type Item = { label: string; path: string } | { label: string; run: () => void } | { h: string };

  const ctx = $derived.by(() => {
    const [kind, id] = parts();
    if (kind === 'node') return { kind, id, title: id, sub: `Hypervisor · ${said(nodes().find((n) => n.node === id)?.status) ?? '…'}`, ico: '▣' };
    if (kind === 'vm' || kind === 'ct') {
      const g = guest(kind === 'vm' ? 'qemu' : 'lxc', id);
      return { kind, id, title: g?.name ?? id, tpl: !!g?.template, sub: `${kind === 'vm' ? 'VM' : 'Container'}${g?.template ? ' template' : ''}`, host: g?.node, ico: kind === 'vm' ? '▭' : '◫' };
    }
    if (kind === 'storage' && id) return { kind, id, title: id, sub: 'Storage', ico: '▤' };
    return { kind: 'dc', id: '', title: 'Datacenter', sub: `${nodes().length} node${nodes().length === 1 ? '' : 's'}`, ico: '▦' };
  });

  const pages = $derived.by((): Item[] => {
    const b = `${ctx.kind}/${ctx.id}`;
    if (ctx.kind === 'storage')
      return [{ label: '← All storage', path: 'storage' }, { h: 'This storage' }, { label: 'Overview', path: b }, { label: 'Contents', path: b + '/contents' }, { label: 'Settings', path: b + '/settings' }, { h: 'Advanced' }, { label: 'Overprovisioning', path: b + '/prov' }];
    if (ctx.kind === 'node')
      return [{ label: 'Overview', path: b }, { label: 'Guests', path: b + '/guests' }, { label: 'Shells', path: b + '/shells' }, { h: 'This node' },
        { label: 'Storage', path: b + '/storage' }, { label: 'Disks', path: b + '/disks' }, { label: 'Network', path: b + '/net' }, { label: 'DNS, hosts & time', path: b + '/system' }, { label: 'Firewall', path: b + '/fw' }, { label: 'Ceph services', path: b + '/ceph' }, { label: 'SAN', path: b + '/san' }, { label: 'Services', path: b + '/services' }, { label: 'Notes & options', path: b + '/options' },
        { h: 'Maintenance' }, { label: 'Updates', path: b + '/updates' }, { label: 'Repositories', path: b + '/repos' }, { label: 'Maintenance mode', path: b + '/maint' }, { label: 'Logs', path: b + '/logs' }, { label: 'API access log', path: b + '/access' }, { label: 'Certificates', path: b + '/certs' }, { label: 'Subscription & report', path: b + '/support' }];
    if (ctx.kind === 'vm')
      return [{ label: 'Overview', path: b }, { label: 'Console', path: b + '/console' }, { h: 'Configure' }, { label: 'Hardware', path: b + '/hw' }, { label: 'Options', path: b + '/opts' }, { label: 'Firewall', path: b + '/fw' }, { label: 'Notes', path: b + '/notes' },
        { h: 'Protect' }, { label: 'Backups', path: b + '/backups' }, { label: 'Snapshots', path: b + '/snaps' }, { label: 'Replication', path: b + '/repl' }, { h: 'Advanced' }, { label: 'Monitor', path: b + '/monitor' }];
    if (ctx.kind === 'ct')
      return [{ label: 'Overview', path: b }, { label: 'Shell', path: b + '/shell' }, { h: 'Configure' }, { label: 'Resources', path: b + '/res' }, { label: 'Network', path: b + '/net' }, { label: 'Options', path: b + '/opts' }, { label: 'Firewall', path: b + '/fw' }, { label: 'Notes', path: b + '/notes' },
        { h: 'Protect' }, { label: 'Backups', path: b + '/backups' }, { label: 'Snapshots', path: b + '/snaps' }, { label: 'Replication', path: b + '/repl' }, { h: 'Fix' }, { label: 'Repair', path: b + '/repair' }];
    return [{ label: 'Hypervisors', path: 'dash' }, { label: 'VMs', path: 'vms' }, { label: 'Containers', path: 'cts' }, { label: 'Tasks', path: 'tasks' }, { label: 'Updates', path: 'updates' }, { label: 'Community scripts', path: 'scripts' }, { label: 'High availability', path: 'ha' },
      { h: 'My pages' }, ...mine.pages.map((p) => ({ label: p.name, path: pathOf(p) })), { label: '+ New page', run: () => newPage() },
      { h: 'Shared resources' }, { label: 'Storage', path: 'storage' }, { label: 'Ceph', path: 'ceph' }, { label: 'Backups', path: 'backups' }, { label: 'SDN & networks', path: 'sdn' }, { label: 'IP addresses', path: 'ipam' }, { label: 'Pools & tags', path: 'pools' }, { label: 'Resource mappings', path: 'mappings' },
      { h: 'Security' }, { label: 'Users & permissions', path: 'users' }, { label: 'Firewall', path: 'firewall' }, { label: 'Certificates', path: 'certs' }, { label: 'Notifications', path: 'notify' },
      { h: 'Advanced' }, { label: 'Cluster setup', path: 'cluster' }, { label: 'Nodes & trust', path: 'trust' }, { label: 'Remove or rebuild nodes', path: 'rebuild' }, { label: 'SAN', path: 'san' }, { label: 'Cluster options', path: 'options' }, { label: 'Custom CPU models', path: 'cpu' }, { label: 'Fabrics & controllers', path: 'fabrics' }, { label: 'Route maps', path: 'routes' }, { label: 'Stats export', path: 'metrics' }, { label: 'Replication', path: 'repl' }, { label: 'Tile gallery', path: 'tiles' },
      { h: 'You' }, { label: 'Appearance', path: 'appearance' }];
  });

  /** Pages that make no sense for a template, which never runs. */
  const NOT_TEMPLATE = /^(vm|ct)\/[^/]+\/(console|shell|snaps|repair|monitor)$/;
  const items = $derived('tpl' in ctx && ctx.tpl ? pages.filter((it) => (!('path' in it) ? !('h' in it) || it.h !== 'Fix' && it.h !== 'Advanced' : !NOT_TEMPLATE.test(it.path))) : pages);

  /** "node/node1/guests" → "node/*\/guests", to look up whether it has a page. */
  const pattern = (p: string) => p.split('/').map((x, i) => (i === 1 ? '*' : x)).join('/');
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') phone.menu = false; }} />
{#if phone.on && phone.menu}<div class="shade" role="presentation" onclick={() => (phone.menu = false)}></div>{/if}
<nav class="ctx on" class:open={phone.menu} inert={phone.on && !phone.menu}>
  {#if ctx.kind !== 'dc'}<div class="back"><span>←</span><a href="#/dash" onclick={nav('dash')}>Datacenter</a></div>{/if}
  <div class="navtitle"><span class="ico">{ctx.ico}</span><div class="navname"><ShortTags><b>{#if ctx.kind === 'node'}<Obj node={ctx.id} />{:else if ctx.kind === 'vm' || ctx.kind === 'ct'}<Obj vmid={ctx.id} label={ctx.title} id="adv" />{:else}{ctx.title}{/if}</b><small>{ctx.sub}{#if 'host' in ctx && ctx.host} · on <Obj node={ctx.host} />{/if}</small></ShortTags></div></div>
  {#each items as it, i (i)}
    {#if 'h' in it}<h6>{it.h}</h6>
    {:else if 'run' in it}<button class="new" onclick={it.run}>{it.label}</button>
    {:else if PORTED.has(pattern(it.path))}
      <a href="#/{it.path}" class:on={route.path === it.path} onclick={nav(it.path)}>{it.label}</a>
    {:else}
      <span class="todo" title="Not available">{it.label}</span>
    {/if}
  {/each}
</nav>

<style>
  .shade { position: fixed; inset: 0; z-index: 41; background: color-mix(in srgb, var(--bg) 70%, transparent); }
  :global(.ev-root.phone) nav { position: fixed; top: 0; bottom: var(--bnav-h); right: 0; width: min(300px, 84vw); z-index: 42; overflow-y: auto; overscroll-behavior: contain; border-right: 0; border-left: 1px solid var(--line); transform: translateX(100%); visibility: hidden; transition: transform .18s, visibility .18s; }
  :global(.ev-root.phone) nav.open { transform: none; visibility: visible; }
  :global(.ev-root.phone) nav > a { padding-top: 10px; padding-bottom: 10px; }
  .new { display: block; width: 100%; padding: 6px 10px 6px 30px; background: none; border: 0; text-align: left; color: var(--acc); font: inherit; cursor: pointer; }
  .todo { display: block; padding: 6px 10px; color: var(--mute); opacity: 0.55; cursor: default; }
</style>
