<script lang="ts">
  // The guest's firewall: on or off, its rules, options and log, and its own
  // aliases and IP sets.
  import { CustomTile, NoticeTile, Page } from '../../tiles';
  import { denied, need } from '../../../lib/rights.svelte';
  import FwRules from '../../FwRules.svelte';
  import FwObjects from '../../FwObjects.svelte';
  import FwLog from '../../FwLog.svelte';
  import FwOptions from '../../FwOptions.svelte';
  import { GUEST_OPTS } from '../../../lib/fwoptions';
  import { optText, optValue } from '../../../lib/nodefw';
  import { setFirewall } from '../../../lib/editors';
  import { addGroupRule, editGuestFwOptions } from '../../../lib/firewallforms';
  import { kept } from '../../../lib/api';
  import { guestOf, base, live, type Kind } from '../../../lib/guest.svelte';
  import { addFwRule } from '../../../lib/creators';
  import { cardsOf, type NetCard } from '../../../lib/fwpicture';

  let { kind, vmid }: { kind: Kind; vmid: string } = $props();

  let tab = $state('rules');
  let clusterOff = $state(false);
  let rules = $state<any[]>([]);
  let opts = $state<any>(null);
  let loaded = $state(false);
  /** The guest's network cards; null when they couldn't be read. */
  let cards = $state<NetCard[] | null>(null);

  async function load() {
    const gg = guestOf(kind, vmid);
    if (!gg) return;
    const B = base(kind, gg);
    const [r, o, c, cfg] = await Promise.all([kept<any[]>(B + '/firewall/rules'), kept(B + '/firewall/options'), kept<any>('/cluster/firewall/options'), kept<any>(B + '/config')]);
    cards = cfg && cardsOf(cfg);
    rules = r ?? []; opts = o; clusterOff = !!c && !c.enable; loaded = true;
  }
  $effect(() => live(load));
  const on = $derived(!!opts?.enable);
  const policy = (k: string) => { const o = GUEST_OPTS.find((x) => x.k === k)!; return optText(o, optValue(o, opts).value); };
  const gg = $derived(guestOf(kind, vmid));
  // strings, so a cluster refresh that changes nothing here doesn't reload the cards
  const fw = $derived(gg ? base(kind, gg) + '/firewall' : '');
  /** Why the user can't change these. */
  const no = $derived(need('VM.Config.Network', `/vms/${vmid}`));
  const name = $derived(gg?.name ?? vmid);
  /** Cards the firewall doesn't cover: each has its own switch, and everything passes on them. */
  const bare = $derived((cards ?? []).filter((c) => !c.on).map((c) => c.id));
  const allBare = $derived(bare.length > 0 && bare.length === cards!.length);
</script>

<Page title="Firewall" guest={{ kind, vmid }} tabs={[['rules', 'Rules'], ['options', 'Options'], ['log', 'Log']]} bind:tab
  buttons={[opts && { label: on ? 'Turn firewall off' : 'Turn firewall on', run: () => setFirewall(fw, !on, name, opts), no }, { label: '+ Use a security group', run: () => addGroupRule(fw, name), no }, { label: '+ Rule', run: () => addFwRule(fw, name), no, look: 'main' }]}
  sub={loaded && (opts ? [{ dot: on && !clusterOff ? '' : 'w' }, on ? 'On.' : 'Off.', `Without a rule, incoming is ${policy('policy_in')} and outgoing is ${policy('policy_out')}.`] : { dot: 'w', text: "The firewall's options couldn't be read." })}>
  {#if on && clusterOff}<NoticeTile kind="warn" text={['Not in force: the', { text: 'cluster firewall', to: 'firewall' }, 'is off. Rules here are kept until it is turned on.']} />{/if}
  {#if on && denied('/cluster/firewall/options')}<NoticeTile text="Whether it is in force depends on the cluster firewall, which you may not see." />{/if}
  {#if on && bare.length}<NoticeTile kind="warn" text={allBare ? 'Nothing is filtered: the firewall is switched off on every network card of this guest. Turn it on where you edit the card.' : `Not filtered on ${bare.join(', ')}: the firewall is switched off on that network card, so everything passes there. Turn it on where you edit the card.`} />{/if}
  {#if !loaded || !fw}<CustomTile title="Rules" loading />
  {:else if tab === 'log'}{#key fw}<FwLog base={fw} hint="Only what the log options or a rule ask for is logged. Turn on “Log incoming” under Options to see blocked traffic." />{/key}
  {:else if tab === 'options'}
    {#if opts}<FwOptions {no} opts={GUEST_OPTS} cfg={opts} edit={() => editGuestFwOptions(fw, name, opts)} />{:else}<NoticeTile kind="bad" text="Couldn't read the options." />{/if}
  {:else}
    <FwRules {no} base={fw} {rules} draw={opts && { center: { obj: { vmid }, id: true }, off: !on || clusterOff || allBare, stateText: !on ? 'Firewall off' : clusterOff ? 'Cluster firewall off' : allBare ? 'On no network card' : 'Firewall on', policy: { in: opts.policy_in ?? 'DROP', out: opts.policy_out ?? 'ACCEPT' } }} what="the rules" path={fw + '/rules'} empty={{ title: 'No rules', text: on ? 'Only the default policy applies.' : 'The firewall is off here, so nothing is filtered.' }} />
    {#key fw}<FwObjects {no} base={fw} where={name} />{/key}
  {/if}
</Page>
