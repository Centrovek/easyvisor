<script lang="ts">
  // A node's own firewall: its rules, options and log. The cluster's rules come after the node's.
  import { CustomTile, NoticeTile, Page } from '../../tiles';
  import { denied, need } from '../../../lib/rights.svelte';
  import { plain } from '../../../lib/rights';
  import FwRules from '../../FwRules.svelte';
  import FwLog from '../../FwLog.svelte';
  import FwOptions from '../../FwOptions.svelte';
  import { get, kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { NODE_OPTS } from '../../../lib/nodefw';
  import { addNodeRule, editNodeRule, toggleNodeRule, moveNodeRule, deleteNodeRule, setNodeFirewall, editNodeFwOptions, fwActive, type FwState } from '../../../lib/nodeforms';

  let { node }: { node: string } = $props();
  let tab = $state('rules');
  let s = $state.raw<FwState | null>(null);
  let failed = $state('');

  async function load() {
    try {
      const B = `/nodes/${node}/firewall`;
      const [rules, opts, cluster, clusterRules] = await Promise.all([get<any[]>(B + '/rules'), get(B + '/options'), kept('/cluster/firewall/options'), kept<any[]>('/cluster/firewall/rules')]);
      s = { rules: rules ?? [], opts: opts ?? {}, cluster, clusterRules: clusterRules ?? [] };
      failed = '';
    } catch (e) { failed = plain(e); }
  }
  $effect(() => live(load));

  const on = $derived(s?.opts.enable !== 0);
  const active = $derived(!!s && fwActive(s));
  const rulesPath = $derived(`/nodes/${node}/firewall/rules`);
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', `/nodes/${node}`));
</script>

<Page title="Firewall" {node} tabs={[['rules', 'Rules'], ['options', 'Options'], ['log', 'Log']]} bind:tab
  buttons={[s && { label: on ? 'Turn off' : 'Turn on', run: () => setNodeFirewall(node, s!, !on), no }, s && { label: '+ Rule', run: () => addNodeRule(node, s!), no, look: 'main' }]}
  sub={s && [{ dot: active ? '' : 'w' }, ...(on && !s.cluster ? [`On for this node. Whether it is in force depends on the cluster firewall, which ${denied('/cluster/firewall/options') ? 'you may not see' : "couldn't be read"}.`]
    : active ? ["On. The node's rules come first, then the", { text: "cluster's", to: 'firewall' }, '.', (s.cluster?.policy_in ?? 'DROP') === 'ACCEPT' ? 'Other incoming traffic is allowed.' : "Other incoming traffic is blocked, except the web interface and SSH from the node's own network."]
    : on ? ['Not in force: the', { text: 'cluster firewall', to: 'firewall' }, 'is off. Rules here are kept until it is turned on.']
    : ['Off for this node. Rules here are kept but not applied.'])]}>
  {#if failed && !denied(rulesPath)}<NoticeTile kind="warn" text={s ? `Couldn't read the firewall of this node just now, so this may be out of date: ${failed}` : `Couldn't read the firewall of this node just now: ${failed}`} />{/if}
  {#if !s}{#if !failed || denied(rulesPath)}<CustomTile title="Rules" loading what="this node's firewall" path={rulesPath} />{/if}
  {:else if tab === 'rules'}
    <FwRules base={`/nodes/${node}/firewall`} rules={s.rules} {no} draw={{ center: { obj: { node } }, off: !active, stateText: active ? 'Firewall on' : on && !s.cluster ? 'Cluster firewall not known' : on ? 'Cluster firewall off' : 'Firewall off', after: s.clusterRules, management: true, policy: { in: s.cluster?.policy_in ?? 'DROP', out: s.cluster?.policy_out ?? 'ACCEPT' } }} doing={{ edit: (r) => editNodeRule(node, s!, r), toggle: (r) => toggleNodeRule(node, s!, r), move: (r, d) => moveNodeRule(node, s!, r, d), del: (r) => deleteNodeRule(node, s!, r), copy: (r) => addNodeRule(node, s!, r) }}
      empty={{ title: 'No rules for this node', text: active || !s.cluster ? "Only the cluster's rules and defaults apply." : 'Add rules that only this node needs. Rules for every node go in the cluster firewall.' }} />
  {:else if tab === 'options'}
    <FwOptions {no} opts={NODE_OPTS} cfg={s.opts} edit={() => editNodeFwOptions(node, s!.opts)} />
  {:else}
    <FwLog base={`/nodes/${node}/firewall`} hint="The node only logs what its log options or a rule ask for. Turn on “Log incoming” under Options to see blocked traffic." />
  {/if}
</Page>
