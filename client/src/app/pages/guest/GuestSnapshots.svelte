<script lang="ts">
  // Snapshots as a tree, with take (no dialog), roll back and delete (one
  // confirmation each).
  import { lock, need, needNew } from '../../../lib/rights.svelte';
  import { CustomTile, ListTile, Page } from '../../tiles';
  import { kept, write, waitTask, taskOk } from '../../../lib/api';
  import { guestOf, base, live, type Kind } from '../../../lib/guest.svelte';
  import { ago } from '../../../lib/format';
  import { openClone } from '../../../lib/clone';
  import { openForm } from '../../../lib/form.svelte';
  import { ask } from '../../../lib/confirm.svelte';

  let { kind, vmid }: { kind: Kind; vmid: string } = $props();
  const g = $derived(guestOf(kind, vmid));

  const no = (p: string) => need(p, `/vms/${vmid}`);
  let snaps = $state<any[]>([]);
  let loaded = $state(false);
  let name = $state('');
  let note = $state('');
  let withRam = $state(false);
  let busy = $state('');

  async function load() {
    const gg = guestOf(kind, vmid);
    if (!gg) return;
    snaps = (await kept<any[]>(base(kind, gg) + '/snapshot')) ?? [];
    loaded = true;
  }
  $effect(() => live(load));

  const list = $derived(snaps.filter((x) => x.name !== 'current'));
  const parentOfNow = $derived(snaps.find((x) => x.name === 'current')?.parent);
  type Row = { s: any; depth: number };
  const rows = $derived.by(() => {
    const out: Row[] = [];
    const walk = (p: string | undefined, d: number) => list.filter((x) => (x.parent ?? undefined) === p).sort((a, b) => (a.snaptime ?? 0) - (b.snaptime ?? 0)).forEach((s) => { out.push({ s, depth: d }); walk(s.name, d + 1); });
    walk(undefined, 0);
    return out;
  });
  const nowDepth = $derived(parentOfNow ? (rows.find((r) => r.s.name === parentOfNow)?.depth ?? 0) + 1 : 0);
  /** The guest as it is now, last in the tree. */
  const NOW: Row = { s: { name: 'now' }, depth: 0 };
  const wait = $derived(busy ? `Wait until this is done: ${busy}` : '');
  const validName = $derived(/^[a-zA-Z][a-zA-Z0-9_-]{1,39}$/.test(name));

  async function run(label: string, f: () => Promise<string>) {
    busy = label;
    try {
      const upid = await f();
      const st = await waitTask(g!.node!, upid, 3600); // memory and big disks take a while
      if (st === 'timeout') await ask({ level: 'block', title: 'Still running', body: `${label}: it goes on by itself. See Tasks for how it goes.` });
      else if (!taskOk(st)) await ask({ level: 'block', title: `${label} didn't finish`, body: st });
    } catch (e) { await ask({ level: 'block', title: `${label} failed`, body: (e as Error).message }); }
    busy = '';
    load();
  }

  function take(e: SubmitEvent) {
    e.preventDefault();
    if (!g || !validName) return;
    const params: Record<string, string | number> = { snapname: name };
    if (note) params.description = note;
    if (kind === 'vm' && withRam && g.status === 'running') params.vmstate = 1;
    const n = name;
    name = ''; note = '';
    run('Snapshot', () => write('POST', base(kind, g) + '/snapshot', params)).then(() => void n);
  }

  async function rollback(s: any) {
    if (!g) return;
    const wasOn = g.status === 'running';
    const ok = await ask({ level: 'quick', title: `Roll back ${g.name} to “${s.name}”?`, ok: 'Roll back', danger: true,
      body: `Everything changed since ${s.snaptime ? ago(s.snaptime) : 'that snapshot'} is lost. Snapshots taken after it stay.`,
      facts: wasOn && !s.vmstate ? [{ k: 'w', t: `The ${kind === 'vm' ? 'VM' : 'container'} is running; it stops and starts again from the snapshot` }] : [] });
    // Proxmox leaves the guest off after a rollback without RAM, unless told to start it
    if (ok) run('Roll back', () => write('POST', `${base(kind, g)}/snapshot/${encodeURIComponent(s.name)}/rollback`, wasOn && !s.vmstate ? { start: 1 } : undefined));
  }

  const editNote = (s: any) => g && openForm({
    title: `Note for “${s.name}”`, ok: 'Save',
    fields: [{ k: 'description', label: 'Note', type: 'textarea', def: String(s.description ?? '').trim() }],
    submit: async (v) => { await write('PUT', `${base(kind, g!)}/snapshot/${encodeURIComponent(s.name)}/config`, { description: v.description }); },
  });

  async function remove(s: any) {
    if (!g) return;
    const ok = await ask({ level: 'quick', title: `Delete snapshot “${s.name}”?`, ok: 'Delete', body: 'The snapshot goes; the guest as it is now stays the same.' });
    if (ok) await run('Delete snapshot', () => write('DELETE', `${base(kind, g)}/snapshot/${encodeURIComponent(s.name)}`));
  }
</script>

<Page title="Snapshots" guest={{ kind, vmid }}>
  <!-- custom: a short form, so taking a snapshot needs no dialog -->
  <CustomTile title="Take a snapshot">
    <form class="snapform" onsubmit={take}>
      <input type="text" placeholder="before-update" bind:value={name} aria-label="Snapshot name" />
      <input type="text" placeholder="Note (optional)" bind:value={note} aria-label="Note" />
      {#if kind === 'vm' && g?.status === 'running'}<label class="sw"><input type="checkbox" bind:checked={withRam} /><span></span>Include RAM</label>{/if}
      <button class="btn" {...lock(no('VM.Snapshot'), !validName || !!busy)} type="submit">{busy === 'Snapshot' ? 'Taking…' : 'Take snapshot'}</button>
    </form>
    {#if name && !validName}<small class="wrong">Start with a letter; letters, numbers, - and _ only.</small>{/if}
  </CustomTile>
  <ListTile title="Snapshots" what="the snapshots" path={g && base(kind, g) + '/snapshot'} rows={!loaded ? null : list.length ? [...rows, NOW] : []} key={(r) => r.s.name} sort="given" pick={false} summary={list.length ? String(list.length) : ''} indent={(r) => (r === NOW ? nowDepth : r.depth)} cols={[
    { label: 'Name', get: (r) => (r === NOW ? { text: '▶ now', strong: true } : { text: r.s.name, strong: true }) },
    { label: 'Taken', get: (r) => (r === NOW ? (g?.status === 'running' ? 'running state' : 'current state') : !!r.s.snaptime && ago(r.s.snaptime)), sort: (r) => (r === NOW ? Infinity : r.s.snaptime ?? 0) },
    { label: 'Note', get: (r) => [r.s.description, !!r.s.vmstate && { chip: 'includes RAM' }], search: true },
    { label: 'Use it', get: (r) => r !== NOW && { text: 'Roll back…', run: () => rollback(r.s), no: wait || no('VM.Snapshot|VM.Snapshot.Rollback') } },
  ]} acts={(r) => r !== NOW && { label: r.s.name, no: wait || no('VM.Snapshot'), edit: () => editNote(r.s), editTitle: 'Edit note', del: () => remove(r.s),
    extra: [['⧉', 'Clone from it', () => g && openClone(g, r.s.name), wait || no('VM.Clone') || needNew()]] }}
    empty={{ title: 'No snapshots', text: 'Take one before risky changes, like an update.' }} foot={[!!busy && `${busy}…`]} />
</Page>

<style>
  .snapform { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .snapform input[type=text] { padding: 7px 9px; background: var(--bg); border: 1px solid var(--line); border-radius: var(--r-sm); color: var(--text); font: inherit; }
  .wrong { color: var(--bad-text); }
</style>
