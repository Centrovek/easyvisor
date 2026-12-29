<script lang="ts">
  // A node's subscription, and the system report that support or the forum may ask for.
  import { FactsTile, Page, TextTile } from '../../tiles';
  import { need } from '../../../lib/rights.svelte';
  import { plain } from '../../../lib/rights';
  import { get, kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { ago } from '../../../lib/format';
  import { SUB_STATE } from '../../../lib/nodeopts';
  import { setSubscription, checkSubscription, delSubscription } from '../../../lib/nodeoptforms';

  let { node }: { node: string } = $props();
  let sub = $state<any>(null);
  let failed = $state(false);
  let report = $state('');
  let busy = $state(false);
  let err = $state('');
  $effect(() => live(async () => { const s = await kept<any>(`/nodes/${node}/subscription`); failed = !s; if (s) sub = s; }));

  const has = $derived(!!sub && sub.status !== 'notfound');
  const bad = $derived(['invalid', 'expired', 'suspended'].includes(sub?.status));

  async function make() {
    busy = true; err = '';
    try { report = (await get<string>(`/nodes/${node}/report`)) ?? ''; } catch (e) { err = plain(e); }
    busy = false;
  }
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', `/nodes/${node}`));
</script>

<Page title="Subscription & report" {node}>
  <FactsTile title="Subscription" what="the subscription" path={`/nodes/${node}/subscription`} error={!sub && failed ? "Couldn't read the subscription." : ''}
    sub={sub && !has && 'No subscription. Proxmox VE works without one; it adds support and the enterprise repository.'}
    buttons={!sub ? [] : [has && { label: 'Remove key', run: () => delSubscription(node), no }, has && { label: 'Check again', run: () => checkSubscription(node), no }, { label: has ? 'Change key' : 'Enter a key', run: () => setSubscription(node), no }]}
    facts={sub && [
      has && { label: 'State', dot: bad ? 'b' : sub.status === 'active' ? '' : 'w', val: SUB_STATE[sub.status] ?? sub.status },
      has && sub.productname && { label: 'Product', val: sub.productname },
      has && sub.key && { label: 'Key', val: sub.key },
      has && sub.nextduedate && { label: 'Next due', val: sub.nextduedate },
      has && !!sub.checktime && { label: 'Last checked', val: ago(sub.checktime) },
      sub.serverid && { label: 'Server ID', val: sub.serverid, adv: true },
      sub.serverid && { label: 'CPU sockets', val: sub.sockets, adv: true },
    ]} foot={[has && sub.status !== 'active' && sub.message]} />
  <TextTile title="System report" mono text={report} file={`${node}-pve-report-${new Date().toISOString().slice(0, 10)}.txt`}
    sub="Versions, hardware, storage, network and guest settings of this node in one text, for support or the forum. It contains addresses and names, so read it before posting it in public."
    buttons={[{ label: busy ? 'Collecting…' : report ? 'Make it again' : 'Make a report', run: make, no: need('Sys.Audit', `/nodes/${node}`), off: busy }]} empty={{ title: 'No report made yet' }} foot={[err && { text: err, tone: 'bad' }]} />
</Page>
