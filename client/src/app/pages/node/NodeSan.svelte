<script lang="ts">
  // What a node sees of storage area networks: LUNs with their paths, iSCSI
  // sessions and NVMe over Fabrics connections (Proxmox VE 9.3 and later).
  import { FactsTile, ListTile, NoticeTile, Page, type Dot } from '../../tiles';
  import { denied, need } from '../../../lib/rights.svelte';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { size } from '../../../lib/format';
  import { health, paths, usedBy, MULTI } from '../../../lib/san';
  import { disconnectNvme } from '../../../lib/sanforms';

  let { node }: { node: string } = $props();
  let luns = $state<any[] | null>(null);
  let targets = $state<any[]>([]);
  let ctrls = $state<any[]>([]);
  let iscsi = $state<any>(null);
  let nvme = $state<any>(null);
  let loaded = $state(false);

  $effect(() => live(async () => {
    const B = `/nodes/${node}/san`;
    const [l, t, c, i, n] = await Promise.all([kept<any[]>(B + '/luns'), kept<any[]>(B + '/iscsi/target'), kept<any[]>(B + '/nvmeof/controller'), kept<any>(B + '/iscsi/status'), kept<any>(B + '/nvmeof/status')]);
    luns = l; targets = t ?? []; ctrls = c ?? []; iscsi = i; nvme = n; loaded = true;
  }));
  const path = $derived(`/nodes/${node}/san/luns`);
  const ST: Record<string, [string, string]> = { 'logged-in': ['', 'connected'], recovering: ['w', 'reconnecting'], failed: ['b', 'failed'], 'not-connected': ['o', 'not connected'] };
</script>

<Page title="SAN" {node} sub={['Storage servers this node reaches over iSCSI, Fibre Channel or NVMe. For all nodes at once and multipath, see', { text: 'Datacenter → SAN', to: 'san' }, '.']}>
  {#if loaded && !luns && !iscsi && !nvme && !denied(path)}<NoticeTile title="Not available" text="Couldn't read the SAN state. It needs Proxmox VE 9.3 or later on the node." />
  {:else}
    <ListTile title="Disks on it (LUNs)" rows={loaded ? luns ?? [] : null} key={(l) => l.devpath} what="this node's SAN connections" {path} why={need('Sys.Audit', `/nodes/${node}`)} cols={[
      { label: 'Disk', get: (l) => [{ text: l.name ?? l.devpath, strong: true }, { small: `${[l.vendor, l.model].filter(Boolean).join(' ')}${l.transport ? ` · ${l.transport}` : ''}`, br: true }] },
      { label: 'Size', get: (l) => size(l.size), sort: (l) => l.size },
      { label: 'Paths', get: (l) => [{ dot: l.state ? health(l.state)[0] : null, title: l.state && health(l.state)[1], text: paths(l) || '—' }, ...(l['path-list'] ?? []).map((p: any) => ({ small: `${p.device ?? ''} ${p.address ?? p['target-wwpn'] ?? ''} ${p['ana-state'] ?? p['checker-state'] ?? p.state ?? ''}`, br: true, adv: true }))], card: 'body' },
      { label: 'Multipath', get: (l) => MULTI[l.multipath] },
      { label: 'Used by', get: (l) => usedBy(l), search: true },
      { label: 'WWID', get: (l) => l.wwid, mono: true, adv: true, search: true },
    ]} empty={{ title: 'No LUNs', text: 'This node sees no disks on a storage network. Add an iSCSI or NVMe storage on the Storage page to connect to one.' }} />
    {#if targets.length}<ListTile title="iSCSI connections" rows={targets} key={(t) => `${t.target} ${t.portal}`} cols={[
      { label: 'Target', get: (t) => t.target }, { label: 'Address', get: (t) => t.portal },
      { label: 'State', get: (t) => { const s = ST[t.state] ?? ['o', 'unknown']; return { dot: s[0] as Dot, text: s[1] }; } },
      { label: 'Disks', get: (t) => (t.devices ?? []).map((d: any) => `LUN ${d.lun} (${String(d.devpath ?? '').replace('/dev/', '')})`).join(', ') },
      { label: 'Storage', get: (t) => t['used-by-storage'] },
    ]} />{/if}
    {#if ctrls.length}<ListTile title="NVMe over Fabrics connections" rows={ctrls} key={(c) => c.controller} cols={[
      { label: 'Connection', get: (c) => [c.controller, { small: `${c.transport ?? ''} · ${c.namespaces ?? 0} disk${c.namespaces === 1 ? '' : 's'}`, br: true }] },
      { label: 'Subsystem', get: (c) => c.subsysnqn }, { label: 'Address', get: (c) => c.portal },
      { label: 'State', get: (c) => ({ dot: c.state === 'live' ? '' : 'w', text: c.state === 'live' ? 'connected' : c.state }) },
      { label: 'Storage', get: (c) => c['used-by-storage'] },
    ]} acts={(c) => ({ no: need('Sys.Modify', '/'), label: c.controller, extra: [['⏏', 'Disconnect', () => disconnectNvme(node, c)]] })} />{/if}
    {#if loaded && !denied(path)}<FactsTile title="This node's names" sub="The storage server needs these to let the node in." facts={[
      { label: 'iSCSI initiator', val: !iscsi ? "couldn't be read" : iscsi.supported ? iscsi['initiator-name'] : 'open-iscsi is not installed' },
      { label: 'NVMe host', val: !nvme ? "couldn't be read" : nvme.supported ? nvme['host-nqn'] ?? nvme.error : 'nvme-cli is not installed' }]} />{/if}
  {/if}
</Page>
