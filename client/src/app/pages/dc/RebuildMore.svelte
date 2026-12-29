<script lang="ts">
  // The small wizard that adds more to what is saved of a node: first what,
  // then where big folders go.
  import Modal from '../../Modal.svelte';
  import Named from '../../Named.svelte';
  import { changed } from '../../../lib/api';
  import { size } from '../../../lib/format';
  import { plain } from '../../../lib/rights';
  import { pathsBad, type Facts } from '../../../lib/rebuildrules';
  import { and } from '../../../lib/rebuildplan';
  import * as run from '../../../lib/rebuildrun.svelte';

  let { f, onclose }: { f: Facts; onclose: () => void } = $props();
  type Item = { path: string; note: string; bytes?: number; big: boolean; web?: boolean };
  type Place = Awaited<ReturnType<typeof run.placesFor>>[number];
  // svelte-ignore state_referenced_locally
  const plan = run.planNow(f);
  // svelte-ignore state_referenced_locally
  const before = [...(plan.extra ?? f.saved?.extra ?? []), ...(plan.big ?? f.saved?.big ?? []).map((b) => b.path)];
  let items = $state<Item[] | null>(null);
  let on = $state<Record<string, boolean>>(Object.fromEntries(before.map((p) => [p, true])));
  let limit = $state({ file: 128 * 1024, all: 600 * 1024 });
  let error = $state(''), status = $state(''), busy = $state(false), touched = $state(false);
  let other = $state('');
  let seen = $state<Awaited<ReturnType<typeof run.lookIn>> | null>(null);
  let step = $state(1);
  let places = $state<Place[]>([]);
  // svelte-ignore state_referenced_locally
  let to = $state<Record<string, string>>(Object.fromEntries((plan.big ?? f.saved?.big ?? []).map((b) => [b.path, b.node ? `${b.store}@${b.node}` : b.store])));

  async function find() {
    error = '';
    try {
      const r = await run.findMore(f);
      limit = { file: r.file, all: r.all };
      items = r.found.map((x) => ({ path: x.path, bytes: x.bytes, big: x.bytes > r.file, web: !!x.web, note: x.web ? "Easyvisor's web server. It starts again by itself" : x.package ? `Changed settings of ${x.package}` : x.dir ? `Folder someone made, ${x.files === 1 ? '1 file' : `${x.files} files`}${x.more ? ' or more' : ''}` : 'File someone made' }));
      for (const x of r.found) if (x.web && on[x.path] === undefined) on[x.path] = true;
      // what was chosen before and wasn't found by itself
      for (const p of before) if (!items.some((x) => x.path === p)) items.push({ path: p, note: 'You added this', big: !!(plan.big ?? f.saved?.big)?.some((b) => b.path === p) });
    } catch (e) { error = plain(e); items ??= []; }
  }
  void find();

  async function add(path: string) {
    const p = path.trim().replace(/\/+$/, ''), bad = p ? pathsBad(p) : 'Enter a full path.';
    error = '';
    if (bad) { error = bad; return; }
    if (items?.some((x) => x.path === p)) { on[p] = true; other = ''; return; }
    busy = true; status = `Looking at ${p}…`;
    try {
      const w = await run.weighIt(f, p);
      items = [...(items ?? []), { path: p, bytes: w.bytes, big: w.bytes > limit.file, note: w.dir ? `You added this folder, ${w.files === 1 ? '1 file' : `${w.files} files`}${w.more ? ' or more' : ''}` : 'You added this file' }];
      on[p] = true; touched = true; other = '';
    } catch (e) { error = plain(e); }
    busy = false; status = '';
  }
  async function browse(path: string) {
    error = '';
    try { seen = await run.lookIn(f, path); } catch (e) { error = plain(e); }
  }
  const up = (p: string) => p.replace(/\/[^/]*$/, '') || '/';
  const picked = $derived((items ?? []).filter((x) => on[x.path]));
  const big = $derived(picked.filter((x) => x.big));
  const small = $derived(picked.filter((x) => !x.big));
  const rest = $derived(f.members.filter((m) => m.name !== f.node).map((m) => m.name));

  async function next() {
    error = '';
    if (small.reduce((a, x) => a + (x.bytes ?? 0), 0) > limit.all / 2) { error = `The small ones are ${size(small.reduce((a, x) => a + (x.bytes ?? 0), 0))} together, and only ${size(limit.all / 2)} fit with the settings. Leave some out.`; return; }
    if (!big.length) return finish();
    busy = true;
    places = await run.placesFor(f);
    busy = false;
    for (const x of big) if (!places.some((p) => p.id === to[x.path])) to[x.path] = places.find((p) => p.free > (x.bytes ?? 0))?.id ?? '';
    step = 2;
  }
  async function finish() {
    error = '';
    const need: Record<string, number> = {};
    for (const x of big) { if (!to[x.path]) { error = `Choose where ${x.path} goes.`; return; } need[to[x.path]] = (need[to[x.path]] ?? 0) + (x.bytes ?? 0); }
    const full = places.find((p) => (need[p.id] ?? 0) > p.free);
    if (full) { error = `${full.store}${full.node ? ` on ${full.node}` : ''} doesn't have enough room for this.`; return; }
    busy = true;
    try {
      await run.choose(f, { extra: small.map((x) => x.path), big: big.map((x) => { const [store, node] = to[x.path].split('@'); return node ? { path: x.path, store, node } : { path: x.path, store }; }) });
      changed(); onclose();
    } catch (e) { error = plain(e); }
    busy = false;
  }
</script>

<Modal title={step === 1 ? 'What else should be saved?' : big.length === 1 ? `Where should ${big[0].path} go?` : 'Where should the big ones go?'} sub={`Save more of ${f.node}, step ${step} of ${big.length || step === 2 ? 2 : 1}`} size="m" {onclose} guard bind:touched {step} {error} {status} onsubmit={() => void (step === 1 ? next() : finish())}>
  {#if step === 1}
    <p class="d-mute"><Named text={`These are on ${f.node} and would be erased with the system disk. Settings that Easyvisor saves anyway aren't listed.`} /></p>
    {#if !items}<p class="d-mute"><Named text={`Looking through ${f.node}…`} /></p>{:else}
      <div class="rows">{#each items as x (x.path)}<label class="d-chk row"><input type="checkbox" bind:checked={on[x.path]} /><span class="w">{x.path}<small class="d-mute">{x.note}</small></span><span class="d-mute">{x.bytes === undefined ? '' : size(x.bytes)}</span></label>{:else}<p class="d-mute">Nothing was found that isn't saved already.</p>{/each}</div>
    {/if}
    <div class="more"><label class="d-fld w">Something else: a file or folder<input type="text" bind:value={other} placeholder="/usr/local/share/icons" onkeydown={(e) => { if (e.key === 'Enter' && other.trim()) { e.preventDefault(); void add(other); } }} /></label>
      <button type="button" class="btn g" onclick={() => void browse(other.trim().startsWith('/') ? other.trim() : '/')}>Browse…</button><button type="button" class="btn g" disabled={busy || !other.trim()} onclick={() => void add(other)}>Add</button></div>
    {#if seen}<div class="seen"><div class="at"><button type="button" class="btn g" disabled={seen.path === '/'} onclick={() => void browse(up(seen!.path))}>Up</button><b class="w">{seen.path}</b><button type="button" class="btn g" onclick={() => (seen = null)}>Close the list</button></div>
      <ul>{#each seen.list as e (e.path)}<li>{#if e.dir}<button type="button" class="d-lnk w" onclick={() => void browse(e.path)}>{e.path.split('/').pop()}/</button>{:else}<span class="w">{e.path.split('/').pop()}</span>{/if}<span class="d-mute">{e.bytes === undefined || e.dir ? '' : size(e.bytes)}</span><button type="button" class="d-lnk" disabled={busy} onclick={() => void add(e.path)}>Add</button></li>{:else}<li class="d-mute">Nothing is in it.</li>{/each}</ul>{#if seen.more}<p class="d-mute">Only the first 400 are shown.</p>{/if}</div>{/if}
  {:else}
    {#each big as x (x.path)}
      <p class="d-mute">{x.bytes === undefined ? `${x.path} is too big to keep with the settings.` : `At ${size(x.bytes)}, ${x.path} is too big to keep with the settings.`}</p>
      <div class="pick" role="radiogroup" aria-label={x.path}>{#each places as p (p.id)}<label class="d-chk opt" class:sel={to[x.path] === p.id}><input type="radio" name={x.path} value={p.id} bind:group={to[x.path]} disabled={p.free < (x.bytes ?? 0)} /><span class="w"><Named text={p.node ? `${p.store} on ${p.node}` : p.store} /><small class="d-mute">{p.kind}, {size(p.free)} free</small></span></label>{:else}<p class="d-bad">No storage that can hold files is on another node. Copy it elsewhere by hand, and leave it out here.</p>{/each}</div>
    {/each}
    {#if small.length}<p class="d-mute"><Named text={small.length === 1 ? `${small[0].path} is small, so it is kept with the settings on ${and(rest)}.` : `The small ones are kept with the settings on ${and(rest)}.`} /></p>{/if}
    <ul class="d-facts"><li class="w">Whoever manages the chosen storage can read this copy, passwords in it included.</li><li>It is packed when the rebuild begins, so programs that write into it should be stopped by then.</li></ul>
  {/if}
  {#snippet left()}{#if step === 2}<button type="button" class="btn g" onclick={() => (step = 1)}>Back</button>{:else}<button type="button" class="btn g" onclick={onclose}>Cancel</button>{/if}{/snippet}
  {#snippet actions()}<button type="submit" class="btn" disabled={busy || !items}>{step === 1 && big.length ? 'Next' : 'Save these too'}</button>{/snippet}
</Modal>

<style>
  .w { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .row { padding: 9px 0; border-top: 1px solid var(--line); align-items: center; }
  .more { display: flex; gap: 8px; align-items: flex-end; margin-top: 12px; flex-wrap: wrap; }
  .seen { margin-top: 10px; background: var(--panel2); border-radius: var(--r-sm); padding: 10px 12px; }
  .at { display: flex; gap: 10px; align-items: center; margin-bottom: 6px; }
  .seen ul { list-style: none; margin: 0; padding: 0; max-height: 220px; overflow: auto; }
  .seen li { display: flex; gap: 12px; padding: 5px 0; border-top: 1px solid var(--line); }
  .pick { display: flex; flex-direction: column; gap: 8px; margin: 0 0 14px; }
  .opt { padding: 10px 12px; background: var(--panel2); border: 1px solid var(--line); border-radius: var(--r-sm); align-items: center; }
  .opt.sel { border-color: var(--acc); }
</style>
