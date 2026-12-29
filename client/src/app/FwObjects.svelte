<script lang="ts">
  // The aliases and IP sets of the cluster's firewall or a guest's.
  import { Inside, ListTile } from './tiles';
  import { addAlias, editAlias, delAlias, addIpset, editIpset, delIpset, addMember, editMember, delMember } from '../lib/firewallforms';
  import { addrText } from '../lib/firewall';
  import { kept } from '../lib/api';
  import { live } from '../lib/guest.svelte';

  let { base, where, no = '' }: { base: string; where: string; /** why the user can't change them */ no?: string } = $props();
  const guest = $derived(base !== '/cluster/firewall');

  let aliases = $state<any[] | null>(null);
  let sets = $state<any[] | null>(null);
  let members = $state<Record<string, any[]>>({});
  let loaded = $state(false);

  async function load() {
    const [a, s] = await Promise.all([kept<any[]>(base + '/aliases'), kept<any[]>(base + '/ipset')]);
    const l = await Promise.all((s ?? []).map(async (x) => [x.name, (await kept<any[]>(`${base}/ipset/${encodeURIComponent(x.name)}`)) ?? []] as const));
    members = Object.fromEntries(l); aliases = a; sets = s; loaded = true;
  }
  $effect(() => live(load));
</script>

<ListTile title="Aliases" rows={loaded ? aliases ?? [] : null} key={(a) => a.name} pick={false} what="the aliases" path={base + '/aliases'} error={loaded && !aliases ? "Couldn't read the aliases." : ''}
  buttons={[{ label: '+ Alias', run: () => addAlias(base, where), no }]} cols={[
    { label: 'Name', get: (a) => [{ text: a.name, strong: true }, a.comment && { small: a.comment, br: true }] },
    { label: 'Address or network', get: (a) => a.cidr, mono: true, search: true },
  ]} acts={(a) => ({ no, label: a.name, edit: () => editAlias(base, a), del: () => delAlias(base, a) })}
  empty={{ title: 'No aliases', text: ['An alias is a name for one address or network.', guest ? "Rules here can use the cluster's aliases too." : 'Every rule in the cluster can use the ones here.'] }} />
<ListTile title="IP sets" rows={loaded ? sets ?? [] : null} key={(s) => s.name} pick={false} what="the IP sets" path={base + '/ipset'} error={loaded && !sets ? "Couldn't read the IP sets." : ''}
  buttons={[{ label: '+ IP set', run: () => addIpset(base, where), no }]} openLabel={(s) => `Addresses in ${s.name}`} cols={[
    { label: 'Name', get: (s) => ({ text: s.name, strong: true }) },
    { label: 'Addresses', get: (s) => members[s.name]?.length ?? 0 },
    { label: 'Note', get: (s) => s.comment, search: true },
  ]} acts={(s) => ({ no, label: s.name, edit: () => editIpset(base, s), del: () => delIpset(base, s, members[s.name]?.length ?? 0) })}
  empty={{ title: 'No IP sets', text: ['An IP set is a named list of addresses and networks.', guest ? "Rules here can use the cluster's IP sets too." : 'Every rule in the cluster can use the ones here.'] }}>
  {#snippet open(s)}<Inside><ListTile title="Addresses in {s.name}" rows={members[s.name] ?? []} key={(m) => m.cidr} pick={false} buttons={[{ label: `+ Address in ${s.name}`, run: () => addMember(base, s.name), no }]} cols={[
    { label: 'Address or alias', get: (m) => ({ mono: addrText(m.cidr) }) },
    { label: 'In the set', get: (m) => (m.nomatch ? 'left out' : 'yes') },
    { label: 'Note', get: (m) => m.comment, search: true },
  ]} acts={(m) => ({ no, label: m.cidr, edit: () => editMember(base, s.name, m), del: () => delMember(base, s.name, m) })} empty={{ title: 'No addresses in this set yet' }} /></Inside>{/snippet}
</ListTile>
