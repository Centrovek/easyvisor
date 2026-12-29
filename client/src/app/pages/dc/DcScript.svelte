<script lang="ts">
  // One community script: what it is, what it makes, its source, and Install.
  import { Page, FactsTile, ListTile, NoticeTile, TextTile } from '../../tiles';
  import type { Fact } from '../../tiles';
  import { go } from '../../router.svelte';
  import { guests } from '../../../lib/cluster.svelte';
  import { about, catName, details, iconUrl, installed, installPath, kindInfo, loadCatalog, pageUrl, sourceUrl, type About, type Catalog, type Details, type Kind, type Script } from '../../../lib/scripts';
  import { accepted } from '../../../lib/scriptsetup.svelte';
  import { installForm, runForm, shellNodes } from '../../../lib/scriptrun';

  let { kind, slug }: { kind: string; slug: string } = $props();
  let cat = $state.raw<Catalog | null>(null);
  let s = $state.raw<Script | null>(null);
  let d = $state.raw<Details | null>(null);
  let a = $state.raw<About | null | undefined>(undefined);
  let mine = $state.raw<number[]>([]);
  let err = $state('');
  $effect(() => { void (async () => {
    try {
      const c = await loadCatalog();
      const x = c.scripts.find((y) => y.kind === (kind as Kind) && y.slug === slug);
      if (!x) throw new Error("There is no such script in the project's newest version.");
      cat = c; s = x;
      about(x).then((r) => (a = r), () => (a = null));
      d = await details(c.sha, x);
    } catch (e) { err = e instanceof Error ? e.message : String(e); }
  })(); });
  $effect(() => { const x = s, g = guests(); if (x && g.length) installed(g, [x]).then((m) => (mine = m.get(x.path) ?? [])); });

  const name = $derived(s?.name ?? slug);
  const host = (u: string) => u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
  const site = $derived(a?.website ?? d?.source);
  const shell = $derived(shellNodes().length ? '' : 'You need Sys.Console on a node.');
  const run = () => { if (!accepted()) go('scripts/setup'); else if (s!.kind === 'ct') installForm(cat!, s!, d!); else runForm(cat!, s!); };

  const facts = $derived<(Fact | false)[] | null>(s && d && [
    { label: 'Category', val: s.cats.map(catName).filter(Boolean).join(', ') },
    !!site && { label: 'Website', val: { text: host(site), href: site } },
    !!a?.docs && { label: 'Documentation', val: { text: host(a.docs), href: a.docs } },
    !!s.port && { label: 'Web page', val: `port ${s.port}` },
    !!a?.login && { label: 'First sign-in', val: { mono: a.login } },
    { label: 'Script by', val: d.author },
    { label: 'Its page', val: { text: 'community-scripts.org', href: pageUrl(s) } },
  ]);
  const size = (v: Record<string, string>) => [v.cpu && `${v.cpu} core${v.cpu === '1' ? '' : 's'}`, v.ram && `${v.ram} MB memory`, v.disk && `${v.disk} GB disk`].filter(Boolean).join(' · ');
  const makes = $derived<(Fact | false)[] | null>(d && (Object.keys(d.systems).length
    ? Object.entries(d.systems).map(([o, v]): Fact => ({ label: `On ${o} ${v.version ?? ''}`, val: size({ ...d!.vars, ...v }) }))
    : [{ label: 'System', val: `${d.vars.os ?? ''} ${d.vars.version ?? ''}` }, { label: 'Size', val: size(d.vars) }] as Fact[])
    .concat([{ label: 'Kind', val: d.vars.unprivileged === '0' ? { text: 'privileged', tone: 'warn', title: 'Root in it is close to root on the node' } : 'unprivileged' },
      { label: 'Asks for', val: d.questions.map((q) => q.label).join(', ') || 'nothing more' }, { label: 'Can update the app', val: d.updateable ? 'yes' : 'no, the app does it itself' }]));
</script>

<Page title={{ icon: s?.icon ? iconUrl(s.icon) : '', text: name }} crumb={[['Community scripts', 'scripts']]} sub={s && `${kindInfo(s.kind).tag} · ${kindInfo(s.kind).how}`}
  buttons={[!!s && { label: `${kindInfo(s.kind).verb}…`, look: 'main', off: !d, no: d?.retired ? 'This script no longer makes new containers.' : shell, run }]}>
  {#if err}<NoticeTile kind="bad" title="Couldn't read this script" text={err} />{/if}
  {#if d?.retired}<NoticeTile kind="warn" title="No longer offered" text="The project took this one out. Its script still updates containers made earlier, but makes no new ones." />{/if}
  {#if s && !accepted()}<NoticeTile kind="warn" title="Made by other people, and runs as root" text="Before the first script runs, read and accept what that means." buttons={[{ label: 'Read and accept', look: 'main', run: () => go('scripts/setup') }]} />{/if}
  {#each a?.notes ?? [] as n, i (i)}<NoticeTile kind={n.warn ? 'warn' : 'info'} text={n.text} />{/each}
  {#if !err}
    <TextTile title="About" text={a === undefined ? null : a?.description || s?.line || ''} empty={{ title: 'No description', text: 'The project no longer publishes its descriptions in a form Easyvisor can read, and this script is newer than the last copy. Its page has one.' }} />
    <FactsTile title="Details" {facts} />
    {#if kind === 'ct' && !d?.retired}<FactsTile title="What it makes" facts={makes} />{/if}
    <FactsTile title="Source" facts={cat && s && [
      { label: 'Script', val: { text: 'read it', href: sourceUrl(cat.sha, s.path) } },
      s.kind === 'ct' && { label: 'Inside the container', val: { text: 'read it', href: sourceUrl(cat.sha, installPath(s)!) } },
      { label: 'Version', val: { mono: cat.sha.slice(0, 7) }, help: 'Runs exactly as it was there, with the shared code of the same day' },
    ]} />
    {#if mine.length}<ListTile title="Installed here" pick={false} rows={mine} cols={[{ label: 'Guest', get: (vmid) => ({ obj: { vmid }, id: true }) }]} key={(x) => String(x)} link={(x) => `${kind}/${x}`} />{/if}
  {/if}
</Page>
