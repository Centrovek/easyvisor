<script lang="ts">
  // Renders the open form (lib/form.svelte.ts).
  import { tick as settled, untrack } from 'svelte';
  import CellView from './tiles/CellView.svelte';
  import Named from './Named.svelte';
  import Modal from './Modal.svelte';
  import Secret from './Secret.svelte';
  import { form, closeForm, runSubmit, list, type Field, type Opt, type Vals } from '../lib/form.svelte';
  import { choiceLoader } from '../lib/formchoices';

  let v = $state<Vals>({});
  let opts = $state<Record<string, Opt[]>>({});
  let errs = $state<Record<string, string>>({});
  let err = $state('');
  let shown = $state('');
  let busy = $state(false);
  let more = $state(false);
  let touched = $state(false);
  let grid = $state<HTMLElement>();
  // extras for file fields, look-up buttons and long tasks
  let files: Record<string, File> = {};
  let hints = $state<Record<string, string[]>>({});
  let notes = $state<Record<string, string>>({});
  let looking = $state('');
  let status = $state('');
  let stop = $state<(() => void) | null>(null);
  let inTask = $state(false);
  /** It said something since it began, so the status line stays until it ends. */
  let said = $state(false);
  /** What is typed in the filter above each long list of tick boxes. */
  let find = $state<Record<string, string>>({});

  const spec = $derived(form.spec);
  const warn = $derived(typeof spec?.warn === 'function' ? spec.warn(v) : spec?.warn);
  const okText = $derived((typeof spec?.ok === 'function' ? spec.ok(v) : spec?.ok) ?? 'Add');
  const visible = (f: Field) => !f.show || f.show(v);
  // a closed form keeps no passwords or secrets
  $effect(() => { if (!spec) untrack(() => { v = {}; shown = ''; }); });

  // a new form: fill defaults, load choices
  $effect(() => {
    const s = form.spec;
    if (!s) return;
    untrack(() => { v = {}; opts = {}; errs = {}; err = ''; shown = ''; busy = false; more = false; files = {}; hints = {}; notes = {}; looking = ''; status = ''; said = false; stop = null; inTask = false; find = {}; touched = false; });
    untrack(() => (async () => {
      for (const f of s.fields) {
        const d = typeof f.def === 'function' ? await f.def(v) : f.def;
        v[f.k] = d ?? (f.type === 'check' ? '' : '');
      }
    })());
  });
  // choices that depend on other values reload when those change
  const loadChoices = $derived(form.spec && choiceLoader());
  $effect(() => {
    const s = form.spec;
    if (!s) return;
    const snap = { ...v };
    for (const f of s.fields) {
      if (!f.options) continue;
      loadChoices!(f, snap, (o) => {
        if (form.spec !== s) return; // closed, or another form by now
        untrack(() => {
          if (JSON.stringify(opts[f.k]) !== JSON.stringify(o)) opts[f.k] = o;
          if (f.type === 'multi') { // drop what can no longer be chosen
            const left = list(v[f.k]).filter((x) => o.some(([y]) => y === x)).join(',');
            if (left !== (v[f.k] ?? '')) v[f.k] = left;
          } else if (!o.some(([x]) => x === v[f.k])) v[f.k] = o[0]?.[0] ?? '';
        });
      });
    }
  });

  async function go() {
    if (!spec || busy) return;
    const fe: Record<string, string> = {};
    for (const f of spec.fields) {
      if (!visible(f)) continue;
      const x = v[f.k] ?? '';
      if (f.req && !x.trim()) fe[f.k] = 'Needed.';
      else if (x && f.check) { const m = f.check(x, v); if (m) fe[f.k] = m; }
    }
    errs = fe;
    if (Object.keys(fe).length) { if (spec.fields.some((f) => fe[f.k] && f.more)) more = true; settled().then(() => grid?.querySelector('.d-bad')?.scrollIntoView({ block: 'center' })); return; }
    busy = true; err = ''; status = ''; said = false;
    const mine = form.spec;
    const still = () => form.spec === mine; // false once this dialog was closed, or replaced by another
    const r = await runSubmit(spec, Object.fromEntries(spec.fields.filter(visible).map((f) => [f.k, v[f.k] ?? ''])),
      { files, say: (m) => { if (still()) { status = m; said = true; } }, onCancel: (f) => { if (still()) stop = f; } }, () => { if (still()) { inTask = true; status = ''; } });
    if (!still()) return;
    busy = false; stop = null; inTask = false; status = ''; said = false;
    if (r.err) err = r.err;
    else if (r.show) shown = r.show;
    else closeForm();
  }
  /** Run a field's look-up button. */
  async function look(f: Field) {
    if (!f.btn || looking) return;
    const mine = form.spec;
    looking = f.k; errs = { ...errs, [f.k]: '' }; notes = { ...notes, [f.k]: '' };
    try {
      const r = await f.btn.run({ ...v });
      if (form.spec !== mine) return;
      Object.assign(v, r.set ?? {});
      if (r.set) touched = true;
      hints = { ...hints, ...r.hints };
      notes = { ...notes, [f.k]: r.note ?? '' };
    } catch (e) { if (form.spec === mine) errs = { ...errs, [f.k]: e instanceof Error ? e.message : String(e) }; }
    finally { if (form.spec === mine) looking = ''; }
  }
  const found = (f: Field) => (opts[f.k] ?? []).filter(([, l]) => l.toLowerCase().includes((find[f.k] ?? '').trim().toLowerCase()));
  function tick(f: Field, xs: string[], on: boolean) {
    touched = true;
    const had = new Set(list(v[f.k]));
    for (const x of xs) on ? had.add(x) : had.delete(x);
    v[f.k] = (opts[f.k] ?? []).map(([x]) => x).filter((x) => had.has(x)).join(',');
  }
  function pick(f: Field, e: Event & { currentTarget: HTMLInputElement }) {
    const x = e.currentTarget.files?.[0];
    if (x) files[f.k] = x; else delete files[f.k];
    v[f.k] = x?.name ?? '';
  }
  /** Fill a text field from a picked file. */
  async function fill(f: Field, e: Event & { currentTarget: HTMLInputElement }) {
    const x = e.currentTarget.files?.[0], mine = form.spec;
    if (!x) return;
    const t = x.size > 1e6 ? null : await x.text().catch(() => null);
    if (form.spec !== mine) return;
    if (t === null) errs = { ...errs, [f.k]: "Couldn't read that file, or it is too big." };
    else { v[f.k] = t; errs = { ...errs, [f.k]: '' }; }
  }
  const hasMore = $derived(!!spec?.fields.some((f) => f.more && visible(f)));
</script>

{#if spec}{#key spec}
  <Modal title={spec.title} onclose={closeForm} onsubmit={shown ? closeForm : go} locked={busy || !!shown} guard bind:touched error={shown ? '' : err} status={!shown && (spec.long || said) ? status : undefined} step={!!shown}>
      {#if shown}
        <p>Done. Copy this now; it isn't shown again:</p>
        <Secret text={shown} />
      {:else}
        {#if spec.intro}<p class="d-mute"><Named text={spec.intro} /></p>{/if}
        {#if warn}<div class="note"><Named text={warn} /></div>{/if}
        <div class="d-grid" bind:this={grid}>
          {#each spec.fields.filter((f) => visible(f) && (!f.more || more)) as f (f.k)}
            {#if f.type === 'multi'}
              {@const all = opts[f.k] ?? []}
              {@const rows = found(f)}
              <div class="multi d-wide" role="group" aria-label={f.label}>
                <span class="mtop"><span>{f.label}{#if f.req}<b class="d-req">*</b>{/if} <small>{list(v[f.k]).length} of {all.length}</small></span>
                  {#if all.length > 8}<input type="search" placeholder="Filter…" aria-label="Filter {f.label}" bind:value={find[f.k]} disabled={busy} />{/if}
                  {#if all.length > 1}<button type="button" class="d-lnk" disabled={busy} onclick={() => tick(f, rows.map(([x]) => x), !rows.every(([x]) => list(v[f.k]).includes(x)))}>{rows.length && rows.every(([x]) => list(v[f.k]).includes(x)) ? 'None' : 'All'}</button>{/if}</span>
                <div class="mlist">{#each rows as [x, l] (x)}<label class="mrow"><input type="checkbox" checked={list(v[f.k]).includes(x)} disabled={busy} onchange={(e) => tick(f, [x], e.currentTarget.checked)} />{#if f.cell?.(x, l)}<span><CellView c={f.cell(x, l)!} /></span>{:else}{l}{/if}</label>
                  {:else}<small>{opts[f.k] ? (all.length ? 'nothing matches' : 'none available') : 'loading…'}</small>{/each}</div>
                {#if errs[f.k]}<small class="d-bad">{errs[f.k]}</small>{:else if f.help}<small><Named text={f.help} /></small>{/if}
              </div>
            {:else}
            <label class={f.type === 'check' ? 'd-chk' : 'd-fld'} class:d-wide={f.wide || f.type === 'textarea' || f.type === 'check'}>
              {#if f.type === 'check'}
                <input type="checkbox" checked={v[f.k] === '1'} onchange={(e) => (v[f.k] = e.currentTarget.checked ? '1' : '')} />
                <span>{f.label}{#if f.help}<small><Named text={f.help} /></small>{/if}</span>
              {:else}
                <span>{f.label}{f.unit ? ` (${f.unit})` : ''}{#if f.req}<b class="d-req">*</b>{/if}</span>
                {#if f.type === 'select'}
                  <select bind:value={v[f.k]} disabled={busy}>
                    {#each opts[f.k] ?? [] as [x, l], j (j)}<option value={x}>{l}</option>{/each}
                    {#if !(opts[f.k] ?? []).length}<option value="">{opts[f.k] ? 'none available' : 'loading…'}</option>{/if}
                  </select>
                {:else if f.type === 'textarea'}
                  <textarea bind:value={v[f.k]} rows={f.accept ? 5 : 3} spellcheck={f.accept ? false : undefined} placeholder={f.placeholder ?? ''} disabled={busy}></textarea>
                  {#if f.accept}<input type="file" aria-label="{f.label} from a file" accept={f.accept} onchange={(e) => fill(f, e)} disabled={busy} />{/if}
                {:else if f.type === 'file'}
                  <input type="file" accept={f.accept} onchange={(e) => pick(f, e)} disabled={busy} />
                {:else if f.type === 'date' || f.type === 'color'}
                  <input type={f.type} bind:value={v[f.k]} disabled={busy} />
                {:else if f.btn || hints[f.k]}
                  <span class="withbtn"><input type="text" list={hints[f.k] ? `evh-${f.k}` : undefined} bind:value={v[f.k]} placeholder={f.placeholder ?? ''} autocomplete="off" disabled={busy} />
                    {#if f.btn}<button type="button" class="btn g" disabled={busy || !!looking || !v[f.k]?.trim()} onclick={() => look(f)}>{looking === f.k ? 'Looking…' : f.btn.label}</button>{/if}</span>
                  {#if hints[f.k]}<datalist id="evh-{f.k}">{#each hints[f.k] as h (h)}<option value={h}></option>{/each}</datalist>{/if}
                {:else}
                  <input type={f.type === 'password' ? 'password' : 'text'} inputmode={f.type === 'number' ? 'numeric' : undefined} bind:value={v[f.k]} placeholder={f.placeholder ?? ''} autocomplete={f.type === 'password' ? 'new-password' : 'off'} disabled={busy} />
                {/if}
                {#if errs[f.k]}<small class="d-bad">{errs[f.k]}</small>{:else if notes[f.k]}<small class="d-good">{notes[f.k]}</small>{:else if f.help}<small><Named text={f.help} /></small>{/if}
              {/if}
            </label>
            {/if}
          {/each}
        </div>
        {#if hasMore}<button type="button" class="d-lnk more" onclick={() => (more = !more)}>{more ? 'Fewer options' : 'More options'}</button>{/if}
      {/if}
      {#snippet left()}
        {#if busy && stop}<button type="button" class="btn g" onclick={() => stop?.()}>Stop</button>
        {:else if inTask && spec.long}<button type="button" class="btn g" title="It carries on; follow it in Tasks" onclick={closeForm}>Close, keep it running</button>{/if}
      {/snippet}
      {#snippet actions()}
        {#if shown}<button type="submit" class="btn">Close</button>
        {:else}
          {#if !busy}<button type="button" class="btn g" onclick={closeForm}>Cancel</button>{/if}
          <button type="submit" class="btn {spec.danger?.(v) ? 'r' : ''}" disabled={busy}>{busy ? 'Working…' : okText}</button>
        {/if}
      {/snippet}
  </Modal>
{/key}{/if}

<style>
  .multi { display: flex; flex-direction: column; gap: 4px; font-size: var(--fs-sm); color: var(--mute); min-width: 0; }
  .mtop { display: flex; align-items: center; gap: 8px; min-height: 24px; }
  .mtop > span { flex: 1; }
  .mtop input { width: 140px; }
  .mlist { max-height: 170px; overflow: auto; background: var(--panel2); border: 1px solid var(--line); border-radius: var(--r-sm); padding: 4px 8px; }
  .mrow { display: flex; align-items: center; gap: 8px; padding: 3px 0; font-size: var(--fs); color: var(--text); cursor: pointer; }
  .mrow input { margin: 0; }
  .multi small { font-size: 11px; }
  .withbtn { display: flex; gap: 6px; }
  .withbtn input { flex: 1; }
  .withbtn .btn { white-space: nowrap; }
  .more { margin-top: 12px; font-size: var(--fs-sm); }
</style>
