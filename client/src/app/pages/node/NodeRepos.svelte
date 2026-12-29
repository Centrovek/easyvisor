<script lang="ts">
  // Where a node gets its packages from: turn repositories on or off, add the standard ones.
  import { ListTile, NoticeTile, Page } from '../../tiles';
  import { need } from '../../../lib/rights.svelte';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { repoList } from '../../../lib/nodeopts';
  import { addRepo, toggleRepo } from '../../../lib/nodeoptforms';

  let { node }: { node: string } = $props();
  let raw = $state<any>(null);
  let failed = $state(false);
  $effect(() => live(async () => { const r = await kept<any>(`/nodes/${node}/apt/repositories`); failed = !r; if (r) raw = r; }));

  const list = $derived(repoList(raw));
  const std = $derived<any[]>(raw?.['standard-repos'] ?? []);
  const pve = $derived(std.filter((x) => x.status && !/ceph/i.test(x.handle)).map((x) => x.handle as string));
  const use = $derived(pve.includes('enterprise') ? 'the enterprise repository, which needs a subscription' : pve.includes('no-subscription') ? 'the free repository (no-subscription)' : pve.includes('test') ? 'the test repository, which can break the node' : '');
  const missing = $derived(std.some((x) => x.status === undefined || x.status === null));
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', `/nodes/${node}`));
</script>

<Page title="Repositories" {node} buttons={[raw && missing && { label: '+ Repository', run: () => addRepo(node, raw), no, look: 'main' }]}
  sub={['Where this node gets its updates.', raw && (use ? `Proxmox VE updates come from ${use}.` : { text: 'No Proxmox VE repository is on, so it gets no Proxmox updates.', tone: 'warn' })]}>
  {#each raw?.errors ?? [] as e (e.path)}<NoticeTile kind="bad" title={e.path} text={e.error} />{/each}
  <ListTile title="Repositories" rows={raw ? list : null} key={(r) => `${r.path} ${r.index}`} sort="given" off={(r) => !r.on} what="the repositories" path={`/nodes/${node}/apt/repositories`} error={!raw && failed ? "Couldn't read the repositories." : ''}
    filters={[['Off', (r) => !r.on], ['Third-party', (r) => !!r.third]]} cols={[
      { label: 'Repository', get: (r) => [r.name, r.third && { chip: 'third-party' }, ...r.notes.map((n) => ({ small: n, br: true }))] },
      { label: 'What', get: (r) => [r.what, { small: r.url, br: true }], search: true },
      { label: 'File', get: (r) => r.path, mono: true, adv: true },
      { label: 'State', get: (r) => (r.on ? 'on' : 'off'), card: 'tag' },
      { label: 'Do', get: (r) => ({ text: r.on ? 'Turn off' : 'Turn on', run: () => toggleRepo(node, r, raw.digest), no }) },
    ]} empty={{ title: 'None' }} foot={['After a change, use “Check now” on the Updates page to refresh the list of updates.']} />
</Page>
