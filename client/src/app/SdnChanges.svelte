<script lang="ts">
  // SDN changes that are saved but not in use yet: what they are, what they
  // would change on a node, and applying or discarding them all together.
  import { Buttons, ChangesTile, NoticeTile } from './tiles';
  import { need } from '../lib/rights.svelte';
  import { plain } from '../lib/rights';
  import { nodes } from '../lib/cluster.svelte';
  import { changes, sdn } from '../lib/sdnstate.svelte';
  import { applySdn, discardSdn, previewSdn } from '../lib/sdnforms';

  const list = $derived(changes());
  const online = $derived(nodes().filter((n) => n.status === 'online').map((n) => n.node!));
  let node = $state('');
  let diff = $state<{ title: string; text: string }[] | null>(null);
  let err = $state('');
  let looking = $state(false);
  // a preview of older changes would mislead
  const key = $derived(JSON.stringify(list));
  $effect(() => { void key; diff = null; err = ''; });

  async function preview() {
    const n = node || online[0], k = key;
    if (!n) return;
    looking = true; err = ''; diff = null;
    try {
      const r = await previewSdn(n);
      if (k === key) diff = [{ title: `Network interfaces on ${n}`, text: r?.['interfaces-diff'] ?? '' }, { title: `Routing (FRR) on ${n}`, text: r?.['frr-diff'] ?? '' }];
    } catch (e) { err = plain(e); }
    looking = false;
  }
  /** Why the user can't change these. */
  const no = $derived(need('SDN.Allocate', '/sdn'));
</script>

{#if sdn.failed}<NoticeTile kind="warn" text={sdn.loaded ? "Couldn't read the SDN settings just now, so this may be out of date." : "Couldn't read the SDN settings just now."} />{/if}
{#if list.length || sdn.applying}
  <ChangesTile sub="Saved, but not in use on the nodes yet." items={list.map((c) => ({ key: c.kind + c.name, name: [c.what, { text: c.name, strong: true }], state: c.state || undefined }))}
    diffs={diff ?? []} foot={[err && { text: `Couldn't get the preview: ${err}`, tone: 'bad' }]}
    buttons={[{ label: 'Discard…', run: () => discardSdn(list), no, off: sdn.applying }, { label: sdn.applying ? 'Applying…' : 'Apply…', run: () => applySdn(list, (b) => (sdn.applying = b)), no, off: sdn.applying, look: 'main' }]}>
    {#snippet left()}<select bind:value={node} aria-label="Node to preview">{#each online as n, i (n)}<option value={i ? n : ''}>{n}</option>{/each}</select>
      <Buttons small list={[{ label: looking ? 'Looking…' : 'Preview', run: preview, off: looking || sdn.applying || !online.length }]} />{/snippet}
  </ChangesTile>
{/if}
