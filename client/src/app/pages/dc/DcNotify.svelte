<script lang="ts">
  // Where alerts go (targets) and which events send them (matchers).
  import { Page, ListTile } from '../../tiles';
  import { denied, need } from '../../../lib/rights.svelte';
  import { testTarget, delTarget, toggleMatcher, delMatcher } from '../../../lib/editors';
  import { addDestination, addNotifyRule, editDestination, editNotifyRule, resetBuiltin } from '../../../lib/notifyforms';
  import { ruleText } from '../../../lib/notify';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';

  let targets = $state<any[] | null>(null);
  let matchers = $state<any[]>([]);
  const KIND: Record<string, string> = { sendmail: 'Email', smtp: 'Email (SMTP)', gotify: 'Gotify', webhook: 'Webhook' };

  /** Comes with Proxmox: it can be changed and put back, but not deleted. */
  const ships = (x: any) => /builtin$/.test(x.origin ?? '');
  const reset = (x: any, path: string): [string, string, () => void][] => (x.origin === 'modified-builtin' ? [['↺', 'Back to the original', () => resetBuiltin(path + encodeURIComponent(x.name), x.name)]] : []);

  async function load() {
    const [t, m] = await Promise.all([kept<any[]>('/cluster/notifications/targets'), kept<any[]>('/cluster/notifications/matchers')]);
    targets = t ?? []; matchers = m ?? [];
  }
  $effect(() => live(load));
  /** Any of these is enough to see them and to send a test. */
  const SEE = 'Mapping.Audit|Mapping.Use|Mapping.Modify';
  /** Why the user can't change these. */
  const no = $derived(need('Mapping.Modify', '/mapping/notifications'));
</script>

<Page title="Notifications" sub="Where alerts go, and which events send them." buttons={[{ label: '+ Rule', run: () => addNotifyRule(), no }, { label: '+ Destination', run: () => addDestination(), no, look: 'main' }]}>
  <ListTile title="Destinations" rows={targets} key={(t) => t.name} what="the notification settings" path="/cluster/notifications/targets" why={need(SEE, '/mapping/notifications')} pick={false} cols={[
    { label: 'Name', get: (t) => ({ dot: t.disable ? 'w' : '', text: t.name }) },
    { label: 'Type', get: (t) => [KIND[t.type] ?? t.type, t.comment && { small: t.comment, br: true }] },
  ]} acts={(t) => ({ no, label: t.name, edit: () => editDestination(t), extra: [['✉', 'Send a test', () => testTarget(t.name), need(SEE, '/mapping/notifications')], ...reset(t, `/endpoints/${t.type}/`)], del: ships(t) ? undefined : () => delTarget(t) })}
    empty={{ title: 'No destinations' }} />
  {#if !denied('/cluster/notifications/targets')}<ListTile title="Rules" many={[{ label: 'Turn on', fits: (m) => !!m.disable, no: () => no, run: toggleMatcher }, { label: 'Turn off', fits: (m) => !m.disable, no: () => no, run: toggleMatcher }]} what="the rules" path="/cluster/notifications/matchers" rows={targets && matchers} key={(m) => m.name} off={(m) => !!m.disable} cols={[
    { label: 'Name', get: (m) => m.name }, { label: 'When', get: (m) => ruleText(m) }, { label: 'Send to', get: (m) => [].concat(m.target ?? []).join(', '), search: true },
    { label: 'Mode', get: (m) => (m.mode ?? 'all') + (m['invert-match'] ? ', inverted' : ''), adv: true },
  ]} acts={(m) => ({ no, label: m.name, extra: [[m.disable ? '▶' : '⏸', m.disable ? 'Turn on' : 'Turn off', () => toggleMatcher(m)], ...reset(m, '/matchers/')], edit: () => editNotifyRule(m), del: ships(m) ? undefined : () => delMatcher(m) })}
    empty={{ title: 'No rules', text: 'Without one, no event sends an alert.' }} />{/if}
</Page>
