<script lang="ts">
  // On the page of a guest that a community script made: what it is, and
  // updating it with that script. Nothing for other guests.
  import { CustomTile, Icon } from '../../tiles';
  import { nav, go } from '../../router.svelte';
  import type { Res } from '../../../lib/cluster.svelte';
  import { lock, need } from '../../../lib/rights.svelte';
  import { about, details, iconName, iconSrcs, loadCatalog, madeBy, pageUrl, type Catalog, type Details, type Script } from '../../../lib/scripts';
  import { accepted } from '../../../lib/scriptsetup.svelte';
  import { updateForm } from '../../../lib/scriptrun';

  let { g, cfg, running }: { g: Res; /** null while it loads */ cfg: any; running: boolean } = $props();
  let cat = $state.raw<Catalog | null>(null);
  let s = $state.raw<Script | null>(null);
  let d = $state.raw<Details | null>(null);
  let text = $state('');
  let err = $state('');
  // only what says which script it was, so the page's own refreshing doesn't start this again
  const mark = $derived(/community-script|proxmox-helper-scripts|helper-scripts\.com/i.test(`${cfg?.tags ?? ''} ${cfg?.description ?? ''}`) ? JSON.stringify([cfg.tags, cfg.description, cfg.hostname ?? cfg.name]) : '');
  $effect(() => {
    if (!mark) { s = null; return; }
    const [tags, description, name] = JSON.parse(mark);
    let on = true;
    (async () => {
      try {
        const c = await loadCatalog();
        const x = madeBy(g.type as 'lxc' | 'qemu', { tags, description, name }, c.scripts);
        if (!on) return;
        cat = c; s = x; err = '';
        text = x?.line ?? '';
        if (x) { about(x).then((a) => { if (on && a?.description) text = a.description; }, () => {}); const y = await details(c.sha, x); if (on) d = y; }
      } catch (e) { if (on) err = e instanceof Error ? e.message : String(e); }
    })();
    return () => { on = false; };
  });
  const no = $derived(g.type !== 'lxc' ? 'VMs are updated from inside.' : d && !d.updateable ? "The script can't update this app. Use the app's own update." : !running ? 'Start the container first.' : need('Sys.Console', `/nodes/${g.node}`));
</script>

{#if mark}
  <!-- a custom tile: a logo, a text, a few facts and one button about the same app -->
  <CustomTile title="Community script" loading={!err && !cat}>
    {#if err}<p class="mute">Couldn't read the list of scripts: {err}</p>
    {:else if s && cat}
      <div class="top"><Icon big src={iconSrcs(iconName(s))} name={s.name} /><div><a href="#/scripts/{s.kind}/{s.slug}" onclick={nav(`scripts/${s.kind}/${s.slug}`)}><b>{s.name}</b></a>{#if d?.updateable && g.type === 'lxc'}{' '}<span class="chip">Updateable</span>{/if}<small>Made by other people, not by Proxmox</small></div></div>
      {#if text}<p>{text}</p>{/if}
      {#if s.port}<div class="row"><span>Web page</span><span>port {s.port}</span></div>{/if}
      <div class="row"><span>Its page</span><a href={pageUrl(s)} target="_blank" rel="noopener">community-scripts.org</a></div>
      {#if d?.updateable && g.type === 'lxc'}<div class="row"><span>In the container</span><code>update</code></div>{/if}
      <button class="btn" {...lock(no, !d)} onclick={() => (accepted() ? updateForm(cat!, s!, g) : go('scripts/setup'))}>Update…</button>
    {:else}<p class="mute">A community script made this, but it isn't clear which one. It may have been renamed or taken out of the project.</p>
    {/if}
  </CustomTile>
{/if}

<style>
  .top { display: flex; gap: 10px; align-items: center; margin-bottom: 8px; }
  .top small { display: block; color: var(--mute); }
  p { margin: 0 0 8px; }
  .mute { color: var(--mute); }
  .btn { margin-top: 10px; }
</style>
