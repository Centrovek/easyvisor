<script lang="ts">
  // Create or change a role: its name and what it allows, by area.
  import Modal from './Modal.svelte';
  import { plain } from '../lib/rights';
  import { untrack } from 'svelte';
  import { access } from '../lib/access.svelte';
  import { privGroups, privsOf, roleCheck, roleDialog, type Role } from '../lib/access';
  import { me } from '../lib/accessforms';
  import { ask } from '../lib/confirm.svelte';
  import { get, write } from '../lib/api';

  let name = $state('');
  let from = $state('');
  let picked = $state<string[]>([]);
  let all = $state<string[]>([]);
  let roles = $state<Role[]>([]);
  let err = $state('');
  let busy = $state(false);
  let touched = $state(false);

  const spec = $derived(access.role);
  const groups = $derived(privGroups(all));
  const close = () => { access.role = null; };

  $effect(() => {
    const s = spec;
    if (!s) return;
    untrack(() => { name = s.old?.roleid ?? ''; from = s.from?.roleid ?? ''; picked = privsOf(s.old ?? s.from); all = []; roles = []; err = ''; busy = false; touched = false; });
    get<Role[]>('/access/roles').then((r) => {
      if (access.role !== s) return;
      roles = r;
      // Administrator always has every privilege this Proxmox version knows
      all = [...new Set(r.flatMap(privsOf))];
    }).catch((e) => { err = plain(e); });
  });

  const toggle = (p: string) => { picked = picked.includes(p) ? picked.filter((x) => x !== p) : [...picked, p]; };
  const toggleAll = (l: string[]) => { touched = true; picked = l.every((p) => picked.includes(p)) ? picked.filter((p) => !l.includes(p)) : [...new Set([...picked, ...l])]; };
  const start = () => { picked = privsOf(roles.find((r) => r.roleid === from)); };

  async function save() {
    if (!spec || busy) return;
    const old = spec.old;
    const id = name.trim();
    err = (!old && roleCheck(id, roles.map((r) => r.roleid))) || (picked.length ? '' : 'Pick at least one thing it allows.');
    if (err) return;
    busy = true;
    try {
      if (old) {
        const [users, acl, now] = await Promise.all([get<any[]>('/access/users?full=1'), get<any[]>('/access/acl'), get<Role[]>('/access/roles')]);
        if (await ask(roleDialog(me(), users, acl, now, id, picked))) { await write('PUT', `/access/roles/${encodeURIComponent(id)}`, { privs: picked.join(',') }); close(); }
      } else { await write('POST', '/access/roles', { roleid: id, privs: picked.join(',') }); close(); }
    } catch (x) { err = plain(x); }
    busy = false;
  }
</script>

{#if spec}
  <Modal title={spec.old ? `Edit role ${spec.old.roleid}` : 'Add a role'} size="l" onclose={close} onsubmit={save} locked={busy} guard bind:touched error={err}>
      {#if !spec.old}
        <div class="d-grid">
          <label class="d-fld">Name<input bind:value={name} autocomplete="off" disabled={busy} /></label>
          <label class="d-fld">Start from<select bind:value={from} onchange={start} disabled={busy}><option value="">nothing</option>{#each roles as r (r.roleid)}<option value={r.roleid}>{r.roleid}</option>{/each}</select></label>
        </div>
      {/if}
      {#each groups as [g, l] (g)}
        <fieldset disabled={busy}><legend>{g} <button type="button" class="d-lnk" onclick={() => toggleAll(l)}>{l.every((p) => picked.includes(p)) ? 'none' : 'all'}</button></legend>
          <div class="privs">{#each l as p (p)}<label class="d-chk"><input type="checkbox" checked={picked.includes(p)} onchange={() => toggle(p)} />{p}</label>{/each}</div></fieldset>
      {:else}{#if !err}<p class="d-mute">Loading…</p>{/if}{/each}
      {#if picked.includes('Permissions.Modify')}<div class="note">Permissions.Modify lets people give themselves any other access.</div>{/if}
      {#snippet actions()}
        <button type="button" class="btn g" disabled={busy} onclick={close}>Cancel</button>
        <button type="submit" class="btn" disabled={busy || !all.length}>{busy ? 'Working…' : spec.old ? 'Save' : 'Add role'}</button>
      {/snippet}
  </Modal>
{/if}

<style>
  fieldset { border: 0; border-top: 1px solid var(--line); margin: 12px 0 0; padding: 6px 0 0; min-width: 0; }
  legend { padding: 0 8px 0 0; font-size: var(--fs-sm); color: var(--mute); }
  .privs { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 2px 12px; }
  .privs .d-chk { font-size: 13px; padding: 2px 0; overflow-wrap: anywhere; }
</style>
