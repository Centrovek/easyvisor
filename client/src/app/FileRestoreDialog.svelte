<script lang="ts">
  // Browse a backup on Proxmox Backup Server and download files or folders
  // from it (lib/filerestore.svelte.ts). Nothing on the guest changes.
  import Modal from './Modal.svelte';
  import { plain } from '../lib/rights';
  import { untrack } from 'svelte';
  import { restoring, closeFiles, listFiles, canDownload, downloadOf, KINDS, type Entry } from '../lib/filerestore.svelte';
  import { size } from '../lib/format';

  type Step = { filepath: string; text: string };
  const TOP: Step = { filepath: '/', text: 'Backup' };
  let path = $state<Step[]>([TOP]);
  let list = $state.raw<Entry[] | null>(null);
  let err = $state('');
  let starting = $state(false);
  let q = $state('');
  let round = 0;

  const b = $derived(restoring.open);
  const when = (t: number) => new Date(t * 1000).toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const MAX = 500;
  const found = $derived((list ?? []).filter((e) => !q || e.text.toLowerCase().includes(q.toLowerCase())));

  $effect(() => { void restoring.open; untrack(() => { round++; if (restoring.open) go([TOP]); }); });

  async function go(to: Step[]) {
    const mine = ++round, from = restoring.open;
    if (!from) return;
    path = to; list = null; err = ''; starting = false; q = '';
    try {
      const l = await listFiles(from, to[to.length - 1].filepath, () => { if (mine === round) starting = true; }, () => mine !== round);
      if (mine === round) list = l;
    } catch (e) { if (mine === round) err = plain(e); }
  }
</script>

{#if b}
  <Modal title="Files in the backup from {when(b.ctime)}" size="l" onclose={closeFiles}>
      <p class="d-mute">Download what you need; nothing on the guest changes. Folders come as .zip, or as .tar.zst, which keeps owners and permissions.</p>
      <div class="bar1">
        <div class="path" role="navigation" aria-label="Folder">{#each path as p, i (i)}{#if i}<span class="d-mute"> / </span>{/if}{#if i < path.length - 1}<button class="d-lnk" onclick={() => go(path.slice(0, i + 1))}>{p.text}</button>{:else}<b>{p.text}</b>{/if}{/each}</div>
        <input type="search" placeholder="Filter this folder…" aria-label="Filter this folder" bind:value={q} />
      </div>
      <div class="list">
        {#if err}<div class="d-bad">{err}</div><button class="btn g" onclick={() => go(path)}>Try again</button>
        {:else if !list}<div class="d-mute" role="status">{starting ? 'The node is starting a small helper VM to read the disks. This can take a minute…' : 'Reading…'}</div>
        {:else}<table><tbody>
          <tr><th>Name</th><th>Kind</th><th>Size</th><th>Changed</th><th></th></tr>
          {#each found.slice(0, MAX) as e (e.filepath)}{@const d = downloadOf(b, e)}
            <tr><td class="nm">{#if e.leaf}{e.text}{:else}<button class="d-lnk" onclick={() => go([...path, { filepath: e.filepath, text: e.text }])}>{e.text}</button>{/if}</td>
              <td>{KINDS[e.type] ?? e.type}</td><td>{e.size != null ? size(e.size) : '—'}</td><td>{e.mtime ? when(e.mtime) : '—'}</td>
              <td class="dl">{#if canDownload(e)}{#if e.type === 'd'}{@const t = downloadOf(b, e, true)}<a href={d.href} download={d.name}>.zip</a> <a href={t.href} download={t.name}>.tar.zst</a>{:else}<a href={d.href} download={d.name}>Download</a>{/if}{/if}</td></tr>
          {:else}<tr><td colspan="5" class="d-mute">{q ? 'Nothing matches.' : 'Empty.'}</td></tr>{/each}
        </tbody></table>
          {#if found.length > MAX}<small class="d-mute">Showing {MAX} of {found.length}. Filter to find the rest.</small>{/if}{/if}
      </div>
      {#snippet left()}<span>A download that fails is explained in Tasks.</span>{/snippet}
      {#snippet actions()}<button type="button" class="btn" onclick={closeFiles}>Close</button>{/snippet}
  </Modal>
{/if}

<style>
  .bar1 { display: flex; gap: 12px; align-items: center; justify-content: space-between; margin-bottom: 8px; }
  .path { min-width: 0; overflow-wrap: anywhere; }
  .list { min-height: 200px; }
  .nm { overflow-wrap: anywhere; }
  .dl { white-space: nowrap; text-align: right; }
  .dl a { margin-left: 10px; }
  .d-bad { margin-bottom: 8px; overflow-wrap: anywhere; }
</style>
