<script lang="ts">
  // A node's notes and its own settings: Wake-on-LAN, how it starts guests, memory, location.
  import { FactsTile, Page, TextTile } from '../../tiles';
  import { need } from '../../../lib/rights.svelte';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { wolOf, placeOf } from '../../../lib/nodeopts';
  import { editNodeNotes, editNodeOptions } from '../../../lib/nodeoptforms';

  let { node }: { node: string } = $props();
  let cfg = $state<any>(null);
  let failed = $state(false);
  $effect(() => live(async () => { const c = await kept<any>(`/nodes/${node}/config`); failed = !c; if (c) cfg = c; }));

  const wol = $derived(wolOf(cfg));
  const place = $derived(placeOf(cfg));
  const path = $derived(`/nodes/${node}/config`);
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', '/'));
</script>

<Page title="Notes & options" {node}>
  <TextTile title="Notes" text={cfg && String(cfg.description ?? '').trim()} plain onEdit={() => editNodeNotes(node, cfg)} {no} what="this node's notes and options" {path} error={failed && !cfg ? "Couldn't read this node's settings." : ''}
    empty={{ title: 'No notes yet', text: 'A good place for where this machine stands and what is special about it.' }} />
  <FactsTile title="Options" onEdit={() => editNodeOptions(node, cfg)} {no} what="this node's notes and options" {path} error={failed && !cfg ? "Couldn't read this node's settings." : ''} facts={cfg && [
    { label: 'Wake-on-LAN', help: 'Lets other nodes switch this one on', def: 'not set', val: wol.mac && [wol.mac, wol['bind-interface'] && { small: `signals sent from ${wol['bind-interface']}`, br: true }, wol['broadcast-address'] && { small: `to ${wol['broadcast-address']}`, br: true }] },
    { label: 'Wait before starting guests', help: 'After the node has started', def: 'no wait', val: !!+cfg['startall-onboot-delay'] && `${cfg['startall-onboot-delay']} s` },
    { label: 'Take memory back from VMs', help: "From VMs with ballooning, when the node's memory is this full", def: '80%', val: cfg['ballooning-target'] !== undefined && `${cfg['ballooning-target']}%` },
    { label: 'Location', def: "the cluster's", val: place.latitude && `${place.name ? place.name + ' · ' : ''}${place.latitude}, ${place.longitude}` },
  ]} />
</Page>
