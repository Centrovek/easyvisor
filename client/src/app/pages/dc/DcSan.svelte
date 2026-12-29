<script lang="ts">
  // Storage area networks over the whole cluster: which node reaches which
  // LUN, and the multipath entries (Proxmox VE 9.3 and later).
  import { ListTile, NoticeTile, Page, joined, type Col } from '../../tiles';
  import { denied, need } from '../../../lib/rights.svelte';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { size } from '../../../lib/format';
  import { health, paths } from '../../../lib/san';
  import { editMultipath, delMultipath, editOverrides } from '../../../lib/sanforms';

  let st = $state<any>(null);
  let entries = $state<any[]>([]);
  let loaded = $state(false);
  $effect(() => live(async () => {
    const [s, e] = await Promise.all([kept<any>('/cluster/san/status'), kept<any[]>('/cluster/multipath/wwid')]);
    st = s; entries = e ?? []; loaded = true;
  }));
  const luns = $derived<any[]>(st?.luns ?? []);
  const names = $derived(Object.keys(st?.nodes ?? {}).sort());
  const troubles = $derived(names.flatMap((n) => [st.nodes[n]['apply-error'], st.nodes[n].error].filter(Boolean).map((t: string) => [n, t])));
  const quiet = $derived(names.filter((n) => st.nodes[n].state === 'no-report'));
  const lunOf = (wwid: string) => luns.find((l) => l.wwid === wwid);
  const RETRY = (r: any) => (r === undefined ? 'default' : r === 'queue' ? 'waits' : r === 'fail' ? 'gives an error' : `tries ${r} times`);
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', '/'));
</script>

<Page title="SAN" advanced sub="Disks on storage servers that several nodes share over iSCSI, Fibre Channel or NVMe, and whether every node reaches them."
  buttons={[st && { label: 'Hardware settings…', run: editOverrides, no }, st && { label: '+ Multipath', run: () => editMultipath(luns), no, look: 'main' }]}>
  {#if loaded && !st && !denied('/cluster/san/status')}<NoticeTile kind="info" title="Not available" text="Couldn't read the SAN state. It needs Proxmox VE 9.3 or later." />
  {:else}
    {#each troubles as [n, t] (n + t)}<NoticeTile kind="bad" text={[{ obj: { node: n } }, `: ${t}`]} />{/each}
    <ListTile title="Shared disks (LUNs)" rows={loaded ? luns : null} key={(l) => l.wwid} what="the SAN state" path="/cluster/san/status" why={need('Sys.Audit', '/')} cols={[
      { label: 'LUN', get: (l) => [{ dot: health(l.state)[0], title: health(l.state)[1], text: l.name ?? l.wwid, strong: true }, l.native && { chip: 'NVMe' }, { small: l.wwid, adv: true, br: true }], search: true },
      { label: 'Size', get: (l) => size(l.size), sort: (l) => l.size },
      { label: 'Used by', get: (l) => l['used-by-storage'], search: true },
      ...names.map((n): Col<any> => ({ label: n, node: n, get: (l) => { const x = l.nodes?.[n]; return x && { dot: health(x.state)[0], text: x.state === 'missing' || x.state === 'unknown' ? health(x.state)[1] : paths(x) || health(x.state)[1] }; } })),
    ]} foot={[!!quiet.length && ['No recent report from', joined(quiet.map((n) => ({ obj: { node: n } }))), '.']]}
      empty={{ title: 'No shared LUNs', text: ['Only needed with a storage server that offers disks over iSCSI, Fibre Channel or NVMe. Connect to one on the', { text: 'Shared storage', to: 'storage' }, 'page.'] }} />
    {#if entries.length}<ListTile title="Multipath entries" rows={entries} key={(e) => e.wwid} cols={[
      { label: 'Name', get: (e) => [{ text: e.alias ?? e.wwid, strong: true }, e.alias && { small: e.wwid, br: true }] },
      { label: 'Nodes', get: (e) => (e.nodes ? String(e.nodes).split(',').join(', ') : 'all') },
      { label: 'Paths expected', get: (e) => e['paths-expected'], card: 'body' },
      { label: 'With every path down', get: (e) => RETRY(e['no-path-retry']) },
    ]} acts={(e) => ({ no, label: e.alias ?? e.wwid, edit: () => editMultipath(luns, e.wwid), del: () => delMultipath(e, lunOf(e.wwid)?.['used-by-storage']) })} />{/if}
    {#if names.length}<ListTile title="Names the storage server needs" adv rows={names} key={(n) => n} pick={false} cols={[
      { label: 'Node', get: (n) => ({ obj: { node: n } }) },
      { label: 'iSCSI', get: (n) => st.nodes[n]['iscsi-initiator-name'] ?? 'no iSCSI' },
      { label: 'NVMe', get: (n) => st.nodes[n]['nvme-host-nqn'] ?? 'no NVMe' },
    ]} />{/if}
  {/if}
</Page>
