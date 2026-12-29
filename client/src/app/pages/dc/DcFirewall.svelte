<script lang="ts">
  // The cluster firewall: on or off, its default policies and rules, security
  // groups, aliases and IP sets. Guests have their own rules on their pages.
  import { CustomTile, NoticeTile, Page } from '../../tiles';
  import { denied, need } from '../../../lib/rights.svelte';
  import FwOverview from '../../FwOverview.svelte';
  import FwRules from '../../FwRules.svelte';
  import FwGroups from '../../FwGroups.svelte';
  import FwObjects from '../../FwObjects.svelte';
  import FwOptions from '../../FwOptions.svelte';
  import { CLUSTER_OPTS, splitRate } from '../../../lib/fwoptions';
  import { setFirewall } from '../../../lib/editors';
  import { addGroupRule, editClusterFwOptions } from '../../../lib/firewallforms';
  import { addFwRule } from '../../../lib/creators';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';

  let tab = $state('rules');
  let o = $state<any>(null);
  let failed = $state(false);
  let rules = $state<any[]>([]);

  async function load() {
    const [a, r] = await Promise.all([kept<any>('/cluster/firewall/options'), kept<any[]>('/cluster/firewall/rules')]);
    failed = !a;
    if (a || !o) o = a ?? {};
    if (r) rules = r;
  }
  $effect(() => live(load));
  const refused = $derived(denied('/cluster/firewall/options'));
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', '/'));
</script>

<Page title="Firewall" sub={o && !failed && [{ dot: o.enable ? '' : 'w', text: o.enable ? 'On for the cluster.' : 'Off for the cluster.' }, o.enable ? `Incoming: ${(o.policy_in ?? 'DROP') === 'ACCEPT' ? 'allowed unless a rule blocks it' : 'blocked unless a rule allows it'}. Outgoing: ${(o.policy_out ?? 'ACCEPT') === 'ACCEPT' ? 'allowed' : 'blocked unless allowed'}.` : 'Rules below are kept but not applied.', 'Guests have their own rules on their pages.']}
  buttons={[o && !failed && { label: o.enable ? 'Turn off' : 'Turn on', run: () => setFirewall('/cluster/firewall', !o.enable, 'the cluster'), no }, { label: '+ Use a security group', run: () => addGroupRule('/cluster/firewall', 'cluster'), no }, { label: '+ Rule', run: () => addFwRule('/cluster/firewall', 'cluster'), no, look: 'main' }]}
  tabs={[['rules', 'Rules'], ['options', 'Options']]} bind:tab>
  {#if refused || o === null}<CustomTile title="Cluster firewall" loading what="the cluster firewall, or whether it is on" path="/cluster/firewall/options" />
  {:else}
    {#if failed}<NoticeTile kind="warn" text="Couldn't read the cluster firewall just now, so this may be out of date." />{/if}
    {#if tab === 'options'}<FwOptions opts={CLUSTER_OPTS} cfg={splitRate(o)} {no} edit={() => editClusterFwOptions(o)} />
    {:else}
      <FwOverview opts={o} {rules} />
      <FwRules base="/cluster/firewall" {rules} {no} title="Rules for every hypervisor" draw={{ center: { text: 'Every hypervisor', strong: true }, off: !o.enable, stateText: o.enable ? 'Firewall on' : 'Firewall off', management: true, policy: { in: o.policy_in ?? 'DROP', out: o.policy_out ?? 'ACCEPT' } }} what="the rules" path="/cluster/firewall/rules" empty={{ title: 'No cluster rules', text: 'With the firewall on, Proxmox still lets the web interface (8006) and SSH in from the local network.' }} />
      <FwGroups clusterRules={rules} />
      <FwObjects base="/cluster/firewall" where="cluster" {no} />
    {/if}
  {/if}
</Page>
