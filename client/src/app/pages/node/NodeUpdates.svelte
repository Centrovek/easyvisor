<script lang="ts">
  // What's waiting to install on this node. "Check now" refreshes the package
  // list (a task); upgrading opens a shell, since apt asks questions.
  import { FactsTile, ListTile, Page } from '../../tiles';
  import { denied, need } from '../../../lib/rights.svelte';
  import { openChangelog } from '../../../lib/logview.svelte';
  import { kept, write, waitTask } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { openConsole } from '../../../lib/consoles.svelte';
  import { ask } from '../../../lib/confirm.svelte';

  let { node }: { node: string } = $props();
  let apt = $state<any[] | null>(null);
  let failed = $state(false);
  let repos = $state<string[]>([]);
  let st = $state<any>(null);
  let checking = $state(false);
  let past = $state<any[]>([]);
  const kernel = $derived((apt ?? []).some((p) => /kernel/.test(p.Package)));

  async function load() {
    const [a, r, s, h] = await Promise.all([kept<any[]>(`/nodes/${node}/apt/update`), kept<any>(`/nodes/${node}/apt/repositories`), kept<any>(`/nodes/${node}/status`), kept<any[]>(`/nodes/${node}/apt/history?limit=15`)]); // the history needs Proxmox VE 9.3
    apt = a ?? apt; failed = !a; st = s; past = h ?? [];
    repos = (r?.files ?? []).flatMap((f: any) => (f.repositories ?? []).filter((x: any) => x.Enabled).map((x: any) => (x.Components ?? []).join(' ') + ' ' + ((x.URIs ?? [])[0] ?? '').replace(/^https?:\/\//, '').split('/')[0]));
  }
  $effect(() => live(load));

  const DID: Record<string, string> = { install: 'installed', reinstall: 'reinstalled', upgrade: 'upgraded', downgrade: 'downgraded', remove: 'removed', purge: 'removed', disappear: 'removed' };
  const did = (t: any) => {
    const n = new Map<string, number>();
    for (const p of t.packages ?? []) { const w = DID[p.action] ?? p.action; n.set(w, (n.get(w) ?? 0) + 1); }
    const k = (t.packages ?? []).find((p: any) => /^(proxmox|pve)-kernel-\d/.test(p.package) && p.action === 'install');
    return ([...n].map(([w, c]) => `${c} ${w}`).join(', ') || 'nothing') + (k ? ', with a new kernel' : '');
  };
  async function showRun(t: any) {
    const out = await kept<string>(`/nodes/${node}/apt/termlog?start-time=${t['start-time']}&start-index=${t['start-index'] ?? 0}`);
    ask({ level: 'block', title: new Date(t['start-time'] * 1000).toLocaleString(), body: `${t['command-line'] ?? ''}${t.error ? ` · ${t.error}` : ''}`,
      pre: `${(t.packages ?? []).map((p: any) => `${p.package}: ${p['old-version'] ?? 'new'} → ${p['new-version'] ?? 'removed'}`).join('\n')}${out ? '\n\n' + out : ''}` });
  }

  async function check() {
    checking = true;
    try { await waitTask(node, await write<string>('POST', `/nodes/${node}/apt/update`), 600); }
    catch (e) { ask({ level: 'block', title: "Couldn't check for updates", body: (e as Error).message }); }
    checking = false;
    load();
  }
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', `/nodes/${node}`));
</script>

<Page title="Updates" {node} buttons={[{ label: checking ? 'Checking…' : 'Check now', run: check, no, off: checking }, { label: 'Upgrade in a shell', run: () => openConsole({ kind: 'shell', node }), no: need('Sys.Console', `/nodes/${node}`), off: !apt?.length, look: 'main' }]}
  sub={apt && [{ dot: apt.length ? 'w' : '', text: apt.length ? `${apt.length} update${apt.length > 1 ? 's' : ''} available` : 'Up to date' }, kernel && '· includes a kernel, reboot needed after', '· For all nodes at once use', { text: 'Datacenter → Updates', to: 'updates' }, '.']}>
  <ListTile title="Waiting to install" rows={apt} key={(p) => p.Package} what="which updates are waiting" path={`/nodes/${node}/apt/update`} error={apt === null && failed ? "Couldn't read the list of updates." : ''} cols={[
    { label: 'Package', get: (p) => ({ text: p.Package, title: p.Title }) },
    { label: 'Installed', get: (p) => p.OldVersion || 'new' },
    { label: 'New version', get: (p) => p.Version },
    { label: 'Changelog', get: (p) => ({ text: "What's new", run: () => openChangelog(node, p), no }) },
  ]} empty={{ title: 'Nothing to install' }} />
  {#if past.length}<ListTile title="History" rows={past} key={(t) => `${t['start-time']}/${t['start-index'] ?? 0}`} sort={[0, -1]} onRow={showRun} cols={[
    { label: 'When', get: (t) => new Date(t['start-time'] * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }), sort: (t) => t['start-time'] },
    { label: 'What changed', get: did, search: true },
    { label: 'By', get: (t) => t['requested-by'] },
    { label: 'Result', get: (t) => { const cut = !t['end-time'] && t.running !== undefined && !t.running; return { dot: t.error || cut ? 'b' : '', text: t.error ? 'failed' : cut ? 'interrupted' : t['end-time'] ? 'done' : 'running' }; } },
  ]} />{/if}
  <FactsTile title="Details" adv facts={[
    { label: 'Repositories', val: repos.join(' · ') || (denied(`/nodes/${node}/apt/repositories`) ? 'you may not see them' : '—') },
    { label: 'Kernel running', val: st?.['current-kernel']?.release }, { label: 'Proxmox VE', val: st?.pveversion }]} />
</Page>
