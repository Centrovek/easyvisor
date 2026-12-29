<script lang="ts">
  // The rules of one firewall: the cluster's, a node's, a guest's, a virtual
  // network's or a security group's (see "base" in lib/firewall.ts), as a
  // drawing of lanes or as one of two lists. The first match decides, so they can be moved.
  import type { Act, Cell, Empty, Frame, Many } from './tiles';
  import FwPicture from './FwPicture.svelte';
  import FwLines from './FwLines.svelte';
  import FwBasic from './FwBasic.svelte';
  import { editFwRule, toggleFwRule, moveFwRule, delFwRule, delFwRules, switchFwRules } from '../lib/editors';
  import { addFwRule } from '../lib/creators';
  import { groupsUsed, readGroups } from '../lib/firewall';
  import { lanesOf, stepTo, type Groups, type Lane, type Policy } from '../lib/fwpicture';
  import { fwView, showAs, type FwView } from '../lib/fwview.svelte';
  import { live } from '../lib/guest.svelte';

  /** What the buttons of a rule do, when it isn't the usual (a node checks that you don't lock yourself out). */
  type Doing = { edit: (r: any) => void; toggle: (r: any) => void; move: (r: any, by: number) => void; del: (r: any) => void; copy: (r: any) => void };
  /** What is drawn beyond the rules. */
  type Draw = { /** the guest, node or group they guard */ center: Cell; /** said inside its wall */ stateText?: Cell; off?: boolean; policy?: Policy; /** the cluster's rules, read after a node's */ after?: any[]; management?: boolean; words?: boolean };
  let { draw, base, rules, no = '', title, doing, empty = { title: 'No rules' }, ...frame }: Frame & { draw: Draw; base: string; rules: any[] | null; /** why the user can't change them */ no?: string; doing?: Doing; empty?: Empty } = $props();
  const d = $derived<Doing>(doing ?? {
    edit: (r) => editFwRule(base, r), toggle: (r) => toggleFwRule(base, rules!, r), move: (r, x) => moveFwRule(base, rules!, r, x),
    del: (r) => delFwRule(base, rules!, r), copy: (r) => addFwRule(base, '', undefined, r) });

  // what is in the security groups used here
  const used = $derived(groupsUsed([...(rules ?? []), ...(draw.after ?? [])]).join());
  let groups = $state.raw<{ of: string; rules: Groups }>({ of: '', rules: {} });
  $effect(() => { const of = used; if (of) return live(async () => { const r = await readGroups(of.split(',')); if (of === used) groups = { of, rules: r }; }); });
  const lanes = $derived(rules && (!used || groups.of === used) ? lanesOf({ rules, after: draw.after, groups: used ? groups.rules : {}, policy: draw.policy, management: draw.management }) : null);

  /** The buttons of a lane in this list. A group's lanes share one rule, so only the first has them. */
  function acts(list: Lane[], l: Lane): Act | null {
    const r = l.rule;
    if (!r || l.cluster || list.find((x) => x.rule === r) !== l) return null;
    const up = stepTo(list, r.pos, -1), down = stepTo(list, r.pos, 1);
    return buttons(r, up, down);
  }
  const buttons = (r: any, up: number, down: number): Act => ({ no, label: 'rule ' + r.pos, del: () => d.del(r), extra: [
    ...(up ? [['↑', 'Move up', () => d.move(r, up)] as [string, string, () => void]] : []),
    ...(down ? [['↓', 'Move down', () => d.move(r, down)] as [string, string, () => void]] : []),
    ...(r.type === 'group' ? [] : [['⧉', 'Copy', () => d.copy(r)] as [string, string, () => void]]),
    [r.enable ? '⏸' : '▶', r.enable ? 'Turn off' : 'Turn on', () => d.toggle(r)]] });
  /** The buttons of a row in the basic list, where one step is one place in Proxmox's list. */
  const rowActs = (r: any): Act => {
    const i = rules!.indexOf(r);
    return { ...buttons(r, i > 0 ? -1 : 0, i < rules!.length - 1 ? 1 : 0), edit: r.type === 'group' && doing ? undefined : () => d.edit(r) };
  };
  /** For ticked rules in the basic list. Not on a node, whose rules have a check of their own. */
  const many = $derived<Many<any>[]>(doing ? [] : [
    { label: 'Turn on', fits: (r) => !r.enable, no: () => no, all: (l) => switchFwRules(base, rules!, l, 1) },
    { label: 'Turn off', fits: (r) => !!r.enable, no: () => no, all: (l) => switchFwRules(base, rules!, l, 0) },
    { label: 'Delete', look: 'bad', no: () => no, all: (l) => delFwRules(base, rules!, l) }]);
  /** A node has no form for the rule that uses a group. */
  const edit = (l: Lane) => (l.rule && !l.cluster && !(l.group && doing) ? () => d.edit(l.rule) : undefined);
  const VIEWS: { id: FwView; label: string }[] = [{ id: 'lanes', label: 'Lanes' }, { id: 'detailed', label: 'Detailed list' }, { id: 'basic', label: 'Basic list' }];
</script>

{#snippet views()}<span class="vsw" role="group" aria-label="View">{#each VIEWS as v (v.id)}<button class:on={fwView.is === v.id} aria-pressed={fwView.is === v.id} onclick={() => showAs(v.id)}>{v.label}</button>{/each}</span>{/snippet}

{#if fwView.is === 'basic'}
  <FwBasic {...frame} title={title ?? 'Rules'} {rules} after={draw.after} acts={rowActs} {many} {empty} actions={views} />
{:else if fwView.is === 'detailed'}
  <FwLines width={820} {...frame} title={title ?? 'Rules'} {lanes} {acts} {edit} {no} {empty} host={draw.center} state={draw.off ? 'off' : 'on'} actions={views} />
{:else}
  <FwPicture {...frame} title={title ?? 'Rules'} {lanes} {acts} {edit} {no} {empty} center={draw.center} stateText={draw.stateText} state={draw.off ? 'off' : 'on'} words={draw.words} actions={views} />
{/if}

<style>
  .vsw { display: inline-flex; border: 1px solid var(--line); border-radius: var(--r-sm); overflow: hidden; }
  .vsw button { background: none; border: 0; color: var(--mute); padding: 1px 8px; cursor: pointer; font: inherit; font-size: var(--fs-sm); }
  .vsw button.on { background: var(--panel2); color: var(--text); }
</style>
