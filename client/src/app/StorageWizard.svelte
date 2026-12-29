<script lang="ts">
  // Adding a storage without knowing the kinds: what will be kept on it, where
  // it is, then the kinds that fit, best one first. The form for the chosen
  // kind (storageforms.ts, diskforms.ts) does the rest.
  import Modal from './Modal.svelte';
  import { go } from './router.svelte';
  import { opt } from '../lib/api';
  import { nodes } from '../lib/cluster.svelte';
  import { createOnDisk, emptyDisks, readDisks } from '../lib/diskforms';
  import { capital, size } from '../lib/format';
  import { need } from '../lib/rights.svelte';
  import { addStorage, useSpare } from '../lib/storageforms';
  import { wizard } from '../lib/storagewizard.svelte';
  import { kindName, kindWhat, placesFor, spareSpace, suggest, type Place, type Spare, type Use } from '../lib/storageview';

  const USE: [Use, string, string][] = [
    ['guests', 'Guest disks', 'The disks of VMs and containers'],
    ['backup', 'Backups', 'Copies of guests, to restore them from'],
    ['files', 'ISOs and templates', 'Files to install VMs and containers from'],
  ];
  const PLACE: Record<Place, [string, string]> = {
    share: ['On another server or a NAS', 'A folder shared over the network. Every node can use it.'],
    pbs: ['On a Proxmox Backup Server', 'Made for backups: small, checked and quick to restore.'],
    ceph: ['In Ceph, on these nodes', 'Kept on several nodes at once, so one may fail.'],
    disk: ['On an empty disk in a node', 'Sets the disk up and erases what is on it.'],
    made: ['On something a node already has', 'A folder, ZFS pool or volume group that exists. Nothing is erased.'],
    san: ['On a SAN', 'Disks from a storage server, over iSCSI or NVMe.'],
  };

  let step = $state<'use' | 'place' | 'kind'>('use');
  let uses = $state<Use[]>(['guests']);
  let place = $state<Place>('share');
  let node = $state('');
  let pick = $state('');
  let ceph = $state(false);
  /** What the chosen node has: empty disks, and pools or folders no storage uses. Null while reading. */
  let spare = $state<Spare[] | null>(null);
  let unread = $state(false);
  let touched = $state(false);
  /** The form for a disk is on its way. */
  let reading = $state(false);

  const fixed = $derived(wizard.open?.node);
  const on = $derived(fixed ?? node);
  const online = $derived(nodes().filter((n) => n.status === 'online').map((n) => n.node!));
  const local = $derived(place === 'disk' || place === 'made');
  const places = $derived(placesFor(uses, ceph, fixed));
  const noDisk = $derived(need('Sys.Modify', '/'));
  const empty = $derived((spare ?? []).filter((s) => s.what === 'disk').length);
  /** Found on the node and fit for what was asked: files need a folder, guest disks anything else. */
  const ready = $derived(place === 'made' ? (spare ?? []).filter((s) => s.what !== 'disk' && uses.includes('guests') !== (s.what === 'folder')) : []);
  const kinds = $derived(suggest(uses, place, empty));
  const options = $derived([...ready.map((s) => ({ id: s.key, s, a: null })), ...kinds.map((a) => ({ id: a.type, s: null, a }))]);
  const chosen = $derived(options.find((o) => o.id === pick) ?? options[0]);

  $effect(() => {
    if (!wizard.open) return;
    step = 'use'; uses = ['guests']; pick = ''; spare = null; ceph = false; touched = false; reading = false;
    opt<any>('/cluster/ceph/status').then((c) => (ceph = !!c));
  });
  $effect(() => { if (!places.includes(place)) place = places[0]; });
  $effect(() => { if (!online.includes(node)) node = online[0] ?? ''; });
  $effect(() => {
    const n = on;
    if (!wizard.open || !local || !n) return;
    spare = null; unread = false;
    Promise.all([readDisks(n), opt<any[]>('/storage')]).then(([d, c]) => {
      if (n !== on) return;
      unread = !d.disks;
      // a list with parts left out would make space look unused
      spare = !d.disks ? [] : spareSpace(d.disks, c && !need('Datastore.Audit', '/storage') ? d.stacks : { vgs: [], thin: [], pools: [], dirs: [] }, c ?? [], n);
    });
  });

  const close = () => { wizard.open = null; };
  const tick = (u: Use, is: boolean) => { uses = USE.map(([k]) => k).filter((k) => (k === u ? is : uses.includes(k))); };
  const back = () => { reading = false; step = step === 'kind' ? 'place' : 'use'; };
  function self() { const n = fixed; close(); addStorage(n); }
  async function next() {
    if (reading) return;
    if (step === 'use') { if (uses.length) step = 'place'; return; }
    if (step === 'place') { if (!(local && (!spare || !on))) { pick = ''; step = 'kind'; } return; }
    const o = chosen, n = on, from = fixed;
    if (!o || (o.a?.disk && !empty)) return;
    let free;
    if (o.a?.disk) {
      const at = wizard.open;
      reading = true; free = await emptyDisks(n);
      if (wizard.open !== at || !reading) return; // closed or gone back meanwhile
      reading = false;
    }
    close();
    // from the Datacenter, storage on one node shows on that node's page
    const done = local && !from ? () => go(`node/${n}/storage`) : undefined;
    if (o.s) useSpare(n, o.s, done);
    else if (o.a.disk) createOnDisk(n, { kind: o.a.disk, free, done });
    else addStorage(from, { type: o.a.type, content: o.a.content, vals: local && !from ? { node: n } : {}, done });
  }
</script>

{#snippet choice(id: string, on: boolean, set: () => void, title: string, text: string, extra: { chip?: string; note?: string; off?: string } = {})}
  <label class="wz" class:on class:off={!!extra.off}>
    <input type="radio" name="ev-wiz-{step}" value={id} checked={on} disabled={!!extra.off} onchange={set} />
    <span><b>{title}</b>{#if extra.chip}<span class="chip">{extra.chip}</span>{/if}<small>{text}</small>{#if extra.note}<small class="w">{extra.note}</small>{/if}{#if extra.off}<small class="w">{extra.off}</small>{/if}</span>
  </label>
{/snippet}

{#if wizard.open}
  <Modal title={step === 'use' ? 'What will you keep on it?' : step === 'place' ? 'Where is it?' : 'Choose the kind of storage'} sub={fixed ? `New storage on ${fixed}` : 'New storage'} onclose={close} onsubmit={next} {step} bind:touched>
    {#if step === 'use'}
      <div class="opts">
        {#each USE as [k, title, text] (k)}
          <label class="wz" class:on={uses.includes(k)}><input type="checkbox" checked={uses.includes(k)} onchange={(e) => tick(k, e.currentTarget.checked)} /><span><b>{title}</b><small>{text}</small></span></label>
        {/each}
      </div>
      {#if !uses.length}<p class="d-mute">Pick at least one.</p>{/if}
    {:else if step === 'place'}
      <div class="opts" role="radiogroup" aria-label="Where is it?">
        {#each places as p (p)}{@render choice(p, place === p, () => (place = p), PLACE[p][0], PLACE[p][1], { off: p === 'disk' ? noDisk : '' })}{/each}
      </div>
      {#if local && !fixed}
        <label class="d-fld"><span>Node</span><select bind:value={node}>{#each online as n (n)}<option value={n}>{n}</option>{/each}</select><small>Only this node can use it. Guests on it can't move to another node without copying their disks.</small></label>
      {/if}
    {:else}
      <div class="opts" role="radiogroup" aria-label="Kind of storage">
        {#each options as o, i (o.id)}
          {#if o.s}{@render choice(o.id, chosen === o, () => (pick = o.id), o.s.what === 'folder' ? o.s.name : `${kindName({ thin: 'lvmthin', zfs: 'zfspool', vg: 'lvm', disk: '' }[o.s.what])} ${o.s.name}`, o.s.free ? `${size(o.s.free)} that no storage uses yet.` : 'A mounted disk that no storage uses yet.', { chip: i ? 'Found here' : 'Suggested' })}
          {:else}{@render choice(o.id, chosen === o, () => (pick = o.id), kindName(o.a.type), `${capital(kindWhat(o.a.type))}. ${o.a.why}`, { chip: i ? '' : 'Suggested', note: o.a.but })}{/if}
        {/each}
      </div>
      {#if place === 'disk' && !empty}<div class="note">{unread ? `Couldn't read the disks of ${on}.` : `${on} has no empty disk. If one may be erased, wipe it first on the node's Disks page.`}</div>{/if}
    {/if}
    {#snippet left()}<button type="button" class="d-lnk" onclick={self}>Pick from all kinds</button>{/snippet}
    {#snippet actions()}
      <button type="button" class="btn g" onclick={close}>Cancel</button>
      {#if step !== 'use'}<button type="button" class="btn g" onclick={back}>Back</button>{/if}
      <button type="submit" class="btn" disabled={reading || (step === 'use' ? !uses.length : step === 'place' ? (local && (!spare || !on)) || (place === 'disk' && !!noDisk) : !chosen || (place === 'disk' && !empty))}>{reading || (step === 'place' && local && !spare) ? 'Reading the disks…' : 'Next'}</button>
    {/snippet}
  </Modal>
{/if}

<style>
  .opts { display: flex; flex-direction: column; gap: 8px; }
  .wz { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--panel2); cursor: pointer; }
  .wz:hover { background: var(--row-hover); }
  .wz.on { border-color: var(--acc); }
  .wz.off { opacity: .6; cursor: default; }
  .wz input { margin: 3px 0 0; flex: none; accent-color: var(--acc); }
  .wz > span { flex: 1; min-width: 0; }
  .wz b { font-weight: 600; }
  .wz .chip { margin-left: 8px; }
  .wz small { display: block; margin-top: 2px; }
  .wz small.w { color: var(--warn-text); }
</style>
