<script lang="ts">
  // A node's DNS servers, time zone and hosts file.
  import { CustomTile, FactsTile, Page, TextTile } from '../../tiles';
  import { need } from '../../../lib/rights.svelte';
  import { get, kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { editDns, editTimezone, saveHosts } from '../../../lib/nodeforms';

  let { node }: { node: string } = $props();
  let dns = $state<any>(null);
  let time = $state<any>(null);
  let hosts = $state<{ data: string; digest?: string } | null>(null);
  let ip = $state<string>();
  let loaded = $state(false);
  // While editing, the text and the version it was based on stay put; refreshes don't touch them.
  let draft = $state<{ data: string; digest?: string } | null>(null);
  let saving = $state(false);
  let off = $state(0); // seconds between this computer's clock and the node's

  async function load() {
    const [d, t, h, st] = await Promise.all([kept(`/nodes/${node}/dns`), kept(`/nodes/${node}/time`), kept<any>(`/nodes/${node}/hosts`), kept<any[]>('/cluster/status')]);
    dns = d; time = t; hosts = h; ip = st?.find((x) => x.type === 'node' && x.name === node)?.ip;
    if (t) off = Math.round(Date.now() / 1000 - (t as any).time);
    loaded = true;
  }
  $effect(() => live(load));

  const clock = $derived.by(() => {
    if (!time) return '';
    const o: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' };
    try { return new Date(time.time * 1000).toLocaleString([], { ...o, timeZone: time.timezone }); }
    catch { return new Date(time.localtime * 1000).toLocaleString([], { ...o, timeZone: 'UTC' }); } // a zone this browser doesn't know
  });

  async function edit() {
    try { const h = await get(`/nodes/${node}/hosts`); draft = { data: h.data, digest: h.digest }; }
    catch { draft = hosts && { ...hosts }; }
  }
  async function save() {
    if (!draft) return;
    saving = true;
    if (await saveHosts(node, draft.data, draft.digest, ip)) { draft = null; await load(); }
    saving = false;
  }
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', `/nodes/${node}`));
</script>

<Page title="DNS, hosts & time" {node}>
  <FactsTile title="DNS" what="the DNS settings" path={`/nodes/${node}/dns`} error={loaded && !dns ? "Couldn't read the DNS settings." : ''} onEdit={dns ? () => editDns(node, dns) : undefined} {no}
    facts={dns && [{ label: 'Search domain', val: dns.search }, { label: 'Servers', val: [dns.dns1, dns.dns2, dns.dns3].filter(Boolean).join(', ') || 'none' }]} />
  <FactsTile title="Time" what="the time settings" path={`/nodes/${node}/time`} error={loaded && !time ? "Couldn't read the time." : ''} onEdit={time ? () => editTimezone(node, time.timezone) : undefined} {no}
    facts={time && [{ label: 'Time zone', val: time.timezone }, { label: 'Time on the node', val: clock },
      Math.abs(off) > 60 && { label: 'Clock', dot: 'w', val: off > 0 ? `${Math.round(Math.abs(off) / 60)} min behind this computer` : `${Math.round(Math.abs(off) / 60)} min ahead of this computer` }]} />
  {#if draft}
    <!-- custom: a whole file to edit; everything else on the pages is edited in a dialog -->
    <CustomTile title="Hosts file" sub="Names this node looks up by itself, before asking DNS. It needs a line for its own name." buttons={[{ label: 'Cancel', run: () => (draft = null), off: saving }, { label: saving ? 'Saving…' : 'Save', run: save, off: saving, look: 'main' }]}>
      <textarea bind:value={draft.data} rows={Math.min(30, Math.max(10, draft.data.split('\n').length + 1))} spellcheck="false" disabled={saving} aria-label="Hosts file"></textarea>
    </CustomTile>
  {:else}<TextTile title="Hosts file" mono sub="Names this node looks up by itself, before asking DNS. It needs a line for its own name." text={hosts && hosts.data} onEdit={edit} {no} what="the hosts file" path={`/nodes/${node}/hosts`} error={loaded && !hosts ? "Couldn't read the hosts file." : ''} empty={{ title: 'Empty' }} />{/if}
</Page>

<style>
  textarea { width: 100%; box-sizing: border-box; background: var(--panel2); border: 1px solid var(--line); color: var(--text); border-radius: var(--r-sm); font: 12px/1.5 var(--font-mono); padding: 10px; resize: vertical; white-space: pre; overflow-x: auto; }
</style>
