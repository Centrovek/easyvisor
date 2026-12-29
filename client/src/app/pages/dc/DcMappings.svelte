<script lang="ts">
  // USB and PCI devices named once across nodes, and which guests use them.
  import { Page, ListTile, joined } from '../../tiles';
  import { need, needSome } from '../../../lib/rights.svelte';
  import { delMapping } from '../../../lib/editors';
  import { addMapping, editMapping } from '../../../lib/mappingforms';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { tagged } from '../../../lib/naming';
  import { cluster, guests, refresh, type Res } from '../../../lib/cluster.svelte';
  import { anyNode, onlineNodes } from './common';
  import type { MapKind } from '../../../lib/mappings';

  type M = { id: string; type: 'USB' | 'PCI' | 'Dir'; nodes: string[]; ids: string[]; users: Res[]; bad: string[] };
  const KIND: Record<M['type'], MapKind> = { USB: 'usb', PCI: 'pci', Dir: 'dir' };
  let maps = $state<M[] | null>(null);

  async function load() {
    if (!cluster.loaded) await refresh(); // the checks below need to know which nodes there are
    const [usb, pci, dir] = await Promise.all([kept<any[]>('/cluster/mapping/usb'), kept<any[]>('/cluster/mapping/pci'), kept<any[]>('/cluster/mapping/dir')]);
    const n = anyNode();
    // each node checks its own entries against the devices it has
    const bad: Record<string, string[]> = {};
    await Promise.all(onlineNodes().flatMap((h) => (['usb', 'pci', 'dir'] as const).map(async (k) => {
      if (![usb, pci, dir][['usb', 'pci', 'dir'].indexOf(k)]?.length) return;
      for (const e of (await kept<any[]>(`/cluster/mapping/${k}?check-node=${h}`)) ?? []) for (const c of e.checks ?? []) (bad[k + e.id] ??= []).push(tagged(`${h}: ${c.message}`));
    })));
    const vms = guests();
    const cfgs = n ? await Promise.all(vms.map(async (g) => ({ g, c: (await kept<any>(`/nodes/${g.node}/${g.type}/${g.vmid}/config`)) ?? {} }))) : [];
    const parse = (e: any, type: M['type']): M => {
      const ent = (e.map ?? []).map((s: string) => Object.fromEntries(s.split(',').map((kv) => kv.split('='))));
      return { id: e.id, type, bad: bad[KIND[type] + e.id] ?? [], nodes: [...new Set(ent.map((x: any) => x.node as string))] as string[], ids: [...new Set(ent.map((x: any) => (x.id ?? x.path) as string).filter(Boolean))] as string[],
        users: cfgs.filter(({ c }) => Object.entries(c).some(([k, v]) => new RegExp(`^${type === 'USB' ? 'usb' : type === 'PCI' ? 'hostpci' : 'virtiofs'}\\d+$`).test(k) && new RegExp(`(mapping|dirid)=${e.id}(,|$)`).test(String(v)))).map(({ g }) => g) };
    };
    maps = [...(usb ?? []).map((e) => parse(e, 'USB')), ...(pci ?? []).map((e) => parse(e, 'PCI')), ...(dir ?? []).map((e) => parse(e, 'Dir'))];
  }
  $effect(() => live(load));
</script>

<Page title="Resource mappings" sub="Give a USB device, PCI device or host folder one name across nodes, so guests using it can move between nodes that have it."
  buttons={[{ label: '+ Mapping', run: () => addMapping(), no: needSome('Mapping.Modify'), look: 'main' }]}>
  <ListTile title="Mappings" what="the mappings" path={['/cluster/mapping/usb', '/cluster/mapping/pci', '/cluster/mapping/dir']} rows={maps} key={(m) => m.type + m.id} cols={[
    { label: 'Name', get: (m) => [{ text: m.id, strong: true }, ...m.bad.map((b) => ({ text: b, tone: 'warn' as const, br: true }))] },
    { label: 'Type', get: (m) => (m.type === 'Dir' ? 'Folder' : m.type) },
    { label: 'Available on', get: (m) => joined(m.nodes.map((node) => ({ obj: { node } }))) },
    { label: 'Used by', get: (m) => joined(m.users.map((r) => ({ obj: { r } }))), search: true },
    { label: 'Device IDs', get: (m) => m.ids.length > 0 && { mono: m.ids.join(', ') }, adv: true, search: true },
  ]} filters={[['USB', (m) => m.type === 'USB'], ['PCI', (m) => m.type === 'PCI'], ['Folder', (m) => m.type === 'Dir']]}
    acts={(m) => ({ no: need('Mapping.Modify', `/mapping/${KIND[m.type]}/${m.id}`), noDel: need('Mapping.Modify', `/mapping/${KIND[m.type]}`), label: m.id, edit: () => editMapping(KIND[m.type], m.id), del: () => delMapping(m) })}
    foot={(maps ?? []).filter((m) => m.nodes.length === 1 && m.users.length).map((m) => `${m.id} exists only on ${m.nodes[0]}, so ${m.users.map((r) => r.name).join(', ')} can't move to another node.`)}
    empty={{ title: `No mappings${(['usb', 'pci', 'dir'] as const).some((k) => need('Mapping.Audit|Mapping.Modify|Mapping.Use', `/mapping/${k}`)) ? ' that you can see' : ''}`, text: "Guests that use a USB stick or graphics card by its raw address can't migrate. A mapping names the device on each node that has one." }} />
</Page>
