<script lang="ts">
  // Community scripts: the list of github.com/community-scripts, with what each
  // app is. Opening one shows its page (DcScript.svelte), where it is run.
  import { Page, ListTile, NoticeTile } from '../../tiles';
  import type { Col, Filter } from '../../tiles';
  import { go } from '../../router.svelte';
  import { guests } from '../../../lib/cluster.svelte';
  import { ago } from '../../../lib/format';
  import { catName, iconUrl, installed, kindInfo, KINDS, loadCatalog, type Catalog, type Script } from '../../../lib/scripts';
  import { accepted } from '../../../lib/scriptsetup.svelte';

  let cat = $state.raw<Catalog | null>(null);
  let err = $state('');
  let mine = $state.raw<Map<string, number[]>>(new Map());
  let topic = $state('');

  async function load(force = false) {
    err = '';
    try { cat = await loadCatalog(force); } catch (e) { err = e instanceof Error ? e.message : String(e); }
  }
  $effect(() => { load(); });
  // which scripts already made a guest here; read again only when the guests change
  const made = $derived(JSON.stringify(guests().map((g) => [g.node, g.type, g.vmid, g.name, g.tags])));
  $effect(() => {
    void made;
    const c = cat, g = guests();
    if (c && g.length) installed(g, c.scripts).then((m) => (mine = m));
  });

  const topics = $derived([...new Set((cat?.scripts ?? []).flatMap((s) => s.cats))].map((id) => ({ id: String(id), name: catName(id) })).filter((x) => x.name).sort((a, b) => a.name.localeCompare(b.name)));
  const rows = $derived(cat && cat.scripts.filter((s) => !topic || s.cats.includes(+topic)));
  const cols: Col<Script>[] = [
    { label: 'Name', get: (s) => ({ icon: s.icon ? iconUrl(s.icon) : '', text: s.name }), sort: (s) => s.name.toLowerCase() },
    { label: 'Kind', get: (s) => kindInfo(s.kind).tag, card: 'tag' },
    { label: 'What it is', get: (s) => s.line, search: true, mute: true, hideNarrow: true, card: 'sub' },
    { label: 'Category', get: (s) => catName(s.cats[0]), search: true, mute: true, hideNarrow: true, card: false },
    { label: 'Installed', get: (s) => (mine.get(s.path) ?? []).slice(0, 3).map((vmid) => ({ obj: { vmid } })), sort: (s) => -(mine.get(s.path)?.length ?? 0) },
  ];
  const filters: Filter<Script>[] = [['Installed', (s) => mine.has(s.path)], ...KINDS.map((k): Filter<Script> => [k.label, (s) => s.kind === k.kind])];
</script>

{#snippet bar()}
  <label>Category <select bind:value={topic}><option value="">all</option>{#each topics as t (t.id)}<option value={t.id}>{t.name}</option>{/each}</select></label>
{/snippet}

<Page title="Community scripts" {bar}
  sub={['Install apps with the scripts of', { text: 'community-scripts.org', href: 'https://community-scripts.org' }, cat && `· read ${ago(cat.at / 1000)}`]}
  buttons={[{ label: 'Check for new scripts', run: () => load(true) }, { label: 'Settings', run: () => go('scripts/setup') }]}>
  {#if !accepted()}<NoticeTile kind="warn" title="Read this before the first one" text="These scripts are made by other people, not by Proxmox or Easyvisor, and run as root on your node. You can look around now. Running one needs the settings page read and accepted first."
    buttons={[{ label: 'Read and accept', look: 'main', run: () => go('scripts/setup') }]} />{/if}
  <ListTile title="Scripts" {rows} {cols} {filters} key={(s) => s.path} link={(s) => `scripts/${s.kind}/${s.slug}`} error={err && `Couldn't read the list: ${err}`} />
</Page>

<style>
  label { color: var(--mute); font-size: var(--fs-sm); }
  select { height: 28px; background: var(--panel2); border: 1px solid var(--line); color: var(--text); border-radius: var(--r-sm); font: inherit; padding: 0 8px; margin-left: 4px; }
</style>
