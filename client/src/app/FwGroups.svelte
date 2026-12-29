<script lang="ts">
  // The cluster's security groups: their rules, and what uses each group.
  import { denied, need } from '../lib/rights.svelte';
  import { Inside, ListTile, joined } from './tiles';
  import FwRules from './FwRules.svelte';
  import { addFwRule } from '../lib/creators';
  import { addGroup, editGroup, delGroup, scanAll } from '../lib/firewallforms';
  import { CLUSTER_FW, groupBase, groupUsers, type Place } from '../lib/firewall';
  import { kept } from '../lib/api';
  import { live } from '../lib/guest.svelte';

  // the cluster rules, so "Used by" follows changes made on the same page
  let { clusterRules = [] }: { clusterRules?: any[] } = $props();

  let groups = $state<any[] | null>(null);
  let failed = $state(false);
  let rules = $state<Record<string, any[]>>({});
  let scan = $state<{ places: Place[]; missed: string[] } | null>(null);

  async function load() {
    const g = await kept<any[]>(CLUSTER_FW + '/groups');
    failed = !g;
    const l = await Promise.all((g ?? []).map(async (x) => [x.group, (await kept<any[]>(groupBase(x.group))) ?? []] as const));
    rules = Object.fromEntries(l); groups = g ?? [];
  }
  $effect(() => live(load));
  // Asks every node and guest, so once per visit and when groups or the
  // cluster's use of them change, not on every refresh.
  const scanKey = $derived(groups?.length ? JSON.stringify([groups.map((g) => g.group), clusterRules.filter((r) => r.type === 'group').map((r) => r.action)]) : '');
  $effect(() => { const k = scanKey; if (k) scanAll().then((s) => { if (k === scanKey) scan = s; }); });
  const users = (group: string) => groupUsers(scan?.places ?? [], group);
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', '/'));
</script>

<ListTile title="Security groups" rows={groups} key={(g) => g.group} error={failed ? "Couldn't read the security groups." : ''} pick={false}
  buttons={[{ label: '+ Security group', run: addGroup, no }]} openLabel={(g) => `Rules of ${g.group}`} cols={[
    { label: 'Name', get: (g) => ({ text: g.group, strong: true }) },
    { label: 'Rules', get: (g) => (denied(groupBase(g.group)) ? 'no access' : rules[g.group]?.length ?? 0) },
    { label: 'Used by', get: (g) => (!scan ? '…' : joined(users(g.group).map((p) => (p.vmid ? { obj: { vmid: p.vmid } } : p.node ? { obj: { node: p.node } } : { text: p.label }))) || (scan.missed.length ? 'none found' : 'nothing')) },
    { label: 'Note', get: (g) => g.comment, search: true },
  ]} acts={(g) => ({ no, label: g.group, edit: () => editGroup(g), del: () => delGroup(g, rules[g.group]?.length ?? 0) })}
  empty={{ title: 'No security groups', text: 'A security group is a named list of rules you can add to any guest, node or the cluster.' }}
  foot={[!!scan?.missed.length && `"Used by" leaves these out, because they couldn't be read: ${scan.missed.join(', ')}.`]}>
  {#snippet open(g)}<Inside><FwRules title="Rules in {g.group}" base={groupBase(g.group)} rules={rules[g.group] ?? []} {no} what="its rules" path={groupBase(g.group)}
    draw={{ center: { text: g.group, strong: true }, stateText: 'Security group', words: false }}
    buttons={[{ label: `+ Rule in ${g.group}`, run: () => addFwRule(groupBase(g.group), `security group ${g.group}`), no }]} empty={{ title: 'No rules in this group yet' }} /></Inside>{/snippet}
</ListTile>
