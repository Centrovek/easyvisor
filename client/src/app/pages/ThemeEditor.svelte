<script lang="ts">
  // Edit a theme: a few choices, what tags show, or every value; beside it a
  // preview in the theme's own values. The rest of Easyvisor changes on saving.
  // How the colors are worked out: lib/themecolors.ts.
  import { CustomTile, NoticeTile, Page } from '../tiles';
  import Bar from '../tiles/Bar.svelte';
  import TagExample from '../TagExample.svelte';
  import { go } from '../router.svelte';
  import { renew } from '../../lib/api';
  import type { Res } from '../../lib/cluster.svelte';
  import { said } from '../../lib/lang';
  import { GUEST_SAYS, NODE_SAYS, saysOf, saysText, type Says } from '../../lib/tags.svelte';
  import { allThemes, deleteAgentTheme, findTheme, isSafe, removeLocal, saveLocal, slug, templates, uploadTheme, useTheme, validate } from '../../lib/theme.svelte';
  import { allTokens, CHECKS, CORNERS, draftOf, GROUPS, isColor, isHex, isPicked, madeReadable, readable, SHAPES, SIZES, SPACING, toSave, workedOut, type Draft, type Tokens } from '../../lib/themecolors';

  let { id }: { id: string } = $props();
  // svelte-ignore state_referenced_locally
  const from = findTheme(id) ?? templates[0];
  const freeName = () => { const base = `${said(from.name)} (my copy)`; let n = base; for (let i = 2; allThemes().some((t) => t.name === n); i++) n = `${base} ${i}`; return n; };
  let name = $state(from.source === 'template' ? freeName() : from.name);
  let d = $state.raw<Draft>(draftOf(from.tokens, templates));
  const t = $derived(allTokens(d, templates));
  let busy = $state(false), bad = $state('');

  // One step back per control, not one for every pixel of dragging in a color picker.
  let old = $state.raw<Draft[]>([]), last = '';
  function put(what: string, next: Partial<Draft>, dragging = false) {
    if (!dragging || what !== last) old = [...old, d];
    last = dragging ? what : '';
    d = { ...d, ...next };
  }
  const settled = () => { last = ''; };
  const undo = () => { const back = old.at(-1); if (back) { d = back; old = old.slice(0, -1); last = ''; } };
  const without = (...keys: string[]) => Object.fromEntries(Object.entries(d.own).filter(([k]) => !keys.includes(k)));
  const own = (set: Tokens) => ({ own: { ...d.own, ...set } });
  /** A value of its own; for the two main colors that is what Basics shows. */
  const setTo = (k: string, v: string, dragging = false) => put(k, k === 'bg' || k === 'acc' ? { [k]: v, own: without(k) } : own({ [k]: v }), dragging);

  let tab = $state<'basics' | 'tags' | 'all'>('basics');
  const TABS = [['basics', 'Basics'], ['tags', 'Tags'], ['all', 'Every value']] as const;
  let group = $state('Page');
  const show = (g: string) => () => { tab = 'all'; group = g; };
  const values = $derived(GROUPS.find(([g]) => g === group)![1]);
  const plainStart = $derived(workedOut(d, templates));

  // ---- examples
  const res = (type: string, name: string, node: string, vmid: number, status: string, cpu: number, tags = '', lock = ''): Res => ({ type, id: `${type}/${vmid || node}`, node, name, vmid: vmid || undefined, status, cpu, maxcpu: 4, mem: cpu * 6e10, maxmem: 6e10, tags, lock: lock || undefined }) as Res;
  const NODES = [res('node', '', 'pve1', 0, 'online', 0.31), res('node', '', 'pve2', 0, 'online', 0.12), res('node', '', 'pve3', 0, 'online', 0.07)];
  const GUESTS = [res('lxc', 'jellyfin', 'pve1', 118, 'running', 0.46, 'media'), res('qemu', 'photos', 'pve1', 121, 'running', 0.82, 'media'), res('qemu', 'test', 'pve2', 130, 'running', 0.23, 'test', 'migrate'), res('lxc', 'music', 'pve3', 122, 'stopped', 0, 'media')];
  const EXAMPLES = [...NODES, ...GUESTS];
  const vars = (x: Tokens) => Object.entries(x).filter(([, v]) => isSafe(v)).map(([k, v]) => `--${k}:${v}`).join(';');
  const look = $derived(vars(t));

  const SAYS = Object.fromEntries(([['icon', { label: 'Icon' }], ['type', { label: 'VM or CT' }], ['id', { label: 'ID' }], ['node', { label: 'Its node' }], ['cpu', { label: 'CPU now' }], ['tags', { label: 'Proxmox tags' }], ['count', { label: 'Number of guests' }], ['mem', { label: 'Memory now' }]] as [Says, { label: string }][]).map(([k, x]) => [k, x.label])) as Record<Says, string>;
  const picks = $derived([
    { title: 'On VMs and containers, also show', key: 'tag-guest', all: [...GUEST_SAYS] as Says[], now: saysOf(t['tag-guest'], false), r: GUESTS[1] },
    { title: 'On nodes, also show', key: 'tag-node', all: [...NODE_SAYS] as Says[], now: saysOf(t['tag-node'], true), r: NODES[0] },
  ]);
  const flip = (key: string, now: Says[], x: Says) => put(key, own({ [key]: saysText(now.includes(x) ? now.filter((y) => y !== x) : [...now, x]) }));

  const failed = $derived(CHECKS.some(([, a, b]) => !readable(t, a, b)));

  async function save() {
    const f = { name: name.trim(), description: from.source === 'template' ? undefined : from.description, tokens: toSave(t) }, v = validate(f);
    if (!v.theme || v.problems.length) { bad = v.problems.join(' ') || 'Check the values.'; return; }
    const agent = from.source === 'agent', next = (agent ? 'agent-' : 'local-') + slug(f.name);
    if (allThemes().some((x) => (from.source === 'template' || x.id !== from.id) && (x.id === next || x.name.toLowerCase() === f.name.toLowerCase()))) { bad = 'There is already a theme with this name. Give it another one.'; return; }
    bad = '';
    if (agent) {
      busy = true;
      try {
        const token = await renew(), err = await uploadTheme(v.theme, token);
        if (err) { bad = err; return; }
        if (next !== from.id) await deleteAgentTheme(from.id, token);
      } catch (e) { bad = (e as Error).message; return; } finally { busy = false; }
      useTheme(next);
    } else {
      if (from.source === 'browser' && next !== from.id) removeLocal(from.id);
      useTheme(saveLocal(v.theme));
    }
    go('appearance');
  }
</script>

{#snippet tag(r: Res, tokens: Tokens = t, beside: 'cpu'[] = [])}<TagExample {r} {tokens} {beside} among={EXAMPLES} />{/snippet}
{#snippet color(k: string, label: string, note = '')}
  <label class="ecolor">{#if isHex(t[k])}<input type="color" value={t[k]} oninput={(e) => setTo(k, e.currentTarget.value, true)} onchange={settled} />
    {:else if isColor(k)}<input type="color" value="#808080" title={t[k]} oninput={(e) => setTo(k, e.currentTarget.value, true)} onchange={settled} />{/if}<span>{label}{#if note}<small>{note}</small>{/if}</span></label>
{/snippet}
{#snippet choice(label: string, list: [string, Tokens][], css: (set: Tokens) => string, lines = false)}
  <div class="epart" role="group" aria-label={label}><b>{label}</b><div class="echoices" class:e4={list.length === 4}>
    {#each list as [n, set] (n)}<button type="button" class="echoice" class:elines={lines} aria-pressed={isPicked(t, set)} style={css(set)} onclick={() => put(label, own(set))}>{n}{#if lines}<span class="egaps" aria-hidden="true" style="gap:{parseInt(set['row-pad']) - 1}px"><i></i><i></i><i></i></span>{/if}</button>{/each}
  </div></div>
{/snippet}

<Page area="You" crumb={[['Appearance', 'appearance']]} title="Edit theme" sub="The preview changes at once; the rest of Easyvisor only when you save."
  buttons={[{ label: 'Undo', run: undo, off: !old.length }, { label: 'Cancel', run: () => go('appearance') }, { label: 'Save theme', look: 'main', run: save, off: busy || !name.trim() }]}>
  {#if bad}<NoticeTile kind="bad" title="Not saved" text={bad} />{/if}
  <!-- custom: controls that show what each choice looks like -->
  <CustomTile title={from.source === 'agent' ? 'For everyone who uses this node' : 'Kept in this browser'} width={330}><div class="eleft">
    <label class="ename"><b>Name</b><input bind:value={name} maxlength="60" /></label>
    <div class="etabs" role="group" aria-label="What to change">{#each TABS as [k, n] (k)}<button type="button" class:on={tab === k} aria-pressed={tab === k} onclick={() => (tab = k)}>{n}</button>{/each}</div>

    {#if tab === 'basics'}
      <div class="epart" role="group" aria-label="Start from"><b>Start from</b><div class="echoices e2">
        {#each templates as s (s.id)}{@const x = allTokens({ ...draftOf(s.tokens, templates), own: {} }, templates)}<button type="button" class="echoice" aria-pressed={d.base === s.id} style="background:{x.panel2};color:{x.text};border-color:{x.line}" onclick={() => put('base', { base: s.id, bg: x.bg, acc: x.acc, own: without(...Object.keys(d.own).filter(isColor)) })}><b>{said(s.name)}</b></button>{/each}
      </div></div>
      <div class="epart"><b>Two colors</b><div class="echoices e2">{@render color('bg', 'Background')}{@render color('acc', 'Accent')}</div><p>Easyvisor works out the other shades from these.</p></div>
      {@render choice('Corners', CORNERS, (s) => `border-radius:${s.r}`)}
      {@render choice('Spacing', SPACING, () => '', true)}
      {@render choice('Text size', SIZES, (s) => `font-size:${s.fs}`)}
    {:else if tab === 'tags'}
      <p>Nodes and guests are tags everywhere. The dot and the name always show.</p>
      {#each picks as p (p.key)}
        <div class="epart" role="group" aria-label={p.title}><b>{p.title}</b><div>
          {#each p.all as x (x)}<label class="epick"><input type="checkbox" checked={p.now.includes(x)} onchange={() => flip(p.key, p.now, x)} /><span>{SAYS[x]}</span><span style={look}>{@render tag(p.r, { ...t, [p.key]: x })}</span></label>{/each}
        </div></div>
      {/each}
      {@render choice('Shape', SHAPES, (s) => `border-radius:${s['tag-r']}`)}
      <p>A tag leaves out what already has a column next to it.</p>
    {:else}
      <p>Click something in the preview, or pick a group.</p>
      <div class="egroups" role="group" aria-label="Group">{#each GROUPS as [g, l] (g)}<button type="button" class:on={group === g} aria-pressed={group === g} onclick={() => (group = g)}><span class="sw3" aria-hidden="true">{#each l.filter(([k]) => isHex(t[k]) && !/-(fg|text)$/.test(k)).slice(0, 4) as [k] (k)}<i style="background:{t[k]}"></i>{/each}</span>{g}</button>{/each}</div>
      <div>{#each values as [k, label] (k)}{@const mine = k in d.own}{@const note = mine ? 'Set by you' : k === 'bg' || k === 'acc' ? 'From Basics' : isColor(k) ? 'Worked out' : 'Standard'}
        <div class="evalue">{#if isColor(k)}{@render color(k, label, note)}{:else}<label class="ecolor"><span>{label}<small>{note}</small></span><input class="etext" value={t[k]} spellcheck="false" onchange={(e) => { const v = e.currentTarget.value.trim(); if (v && isSafe(v)) setTo(k, v); else e.currentTarget.value = t[k]; }} /></label>{/if}
          {#if mine}<button type="button" class="reset" onclick={() => put('reset', { own: without(k) })} title={`Back to ${plainStart[k]}`}>Reset</button>{/if}</div>
      {/each}</div>
    {/if}

    <section class="echecks"><b>Can it be read?</b>
      {#each CHECKS as [label, a, b] (label)}{@const ok = readable(t, a, b)}<div><span class="sample" style="background:{t[b]};color:{t[a]}">{label}</span><span class:warn={!ok} class:ok>{ok ? 'Easy to read' : 'Hard to read'}</span></div>{/each}
      {#if failed}<button type="button" class="btn g" onclick={() => put('fix', madeReadable(d, templates))}>Make it readable</button>{/if}
    </section>
  </div></CustomTile>

  <!-- custom: a small page drawn in the values being edited, not in the ones in use -->
  <CustomTile title="Preview" width={560}>
    <div class="pv" style={look} role="region" aria-label="Preview">
      <div class="phead"><div><button type="button" class="pbtn phead1" onclick={show('Page')}>Overview</button><small>3 nodes, 4 guests</small></div>
        <div class="pbtns"><button type="button" class="b2" onclick={show('Page')}>Migrate</button><button type="button" class="b1" onclick={show('Accent')}>+ Create container</button></div></div>
      <div class="ptiles">
        <section><h3>Nodes</h3><div class="inline">{#each NODES as n (n.id)}<button type="button" class="pbtn" onclick={() => (tab = 'tags')}>{@render tag(n)}</button>{/each}</div></section>
        <section><h3>Guests</h3>{#each GUESTS as g (g.id)}<div class="pguest"><button type="button" class="pbtn" onclick={() => (tab = 'tags')}>{@render tag(g, t, ['cpu'])}</button><span>{#if g.status === 'running'}<Bar b={{ value: (g.cpu ?? 0) * 100, max: 100 }} text={`${Math.round((g.cpu ?? 0) * 100)}%`} />{:else}<small>stopped</small>{/if}</span></div>{/each}</section>
        <section><h3>CPU now</h3><button type="button" class="pbtn pwide" onclick={show('Graphs')} aria-label="Graph colors"><svg aria-hidden="true" viewBox="0 0 300 110" preserveAspectRatio="none">{#each ['M0 90L50 80L100 86L150 60L200 66L250 48L300 52', 'M0 60L50 66L100 50L150 56L200 40L250 44L300 30', 'M0 100L50 98L100 100L150 92L200 95L250 88L300 90'] as path, i (i)}<path d={path} style="stroke:var(--chart-{i + 1})" />{/each}</svg></button><button type="button" class="pbtn plink" onclick={show('Accent')}>Show the last day</button></section>
        <section><h3>Needs attention</h3><div class="inline"><button type="button" class="pbtn" onclick={show('Status')} aria-label="Status colors"><span class="dot b"></span></button>Backup of <button type="button" class="pbtn" onclick={() => (tab = 'tags')}>{@render tag(GUESTS[1])}</button> on <button type="button" class="pbtn" onclick={() => (tab = 'tags')}>{@render tag(NODES[0])}</button> failed <small>2 hours ago</small></div></section>
      </div>
    </div>
  </CustomTile>
</Page>

<style>
  .eleft { display: flex; flex-direction: column; gap: 18px; }
  .eleft p, small { color: var(--mute); margin: 0; }
  .eleft b { font-weight: 600; }
  .epart { display: flex; flex-direction: column; gap: 8px; }
  .ename { display: flex; flex-direction: column; gap: 6px; }
  .ename input, .etext { height: 32px; box-sizing: border-box; min-width: 0; background: var(--panel2); border: 1px solid var(--line); color: var(--text); border-radius: var(--r-sm); font: inherit; padding: 0 8px; }
  .etext { width: 45%; font-family: var(--font-mono); font-size: var(--fs-sm); margin-left: auto; }
  .etabs, .egroups { display: flex; flex-wrap: wrap; gap: 6px; }
  .etabs button, .egroups button, .reset { min-height: 34px; padding: 0 12px; border-radius: var(--r-sm); border: 1px solid var(--line); background: var(--panel2); color: var(--text); font: inherit; cursor: pointer; }
  .etabs button.on, .egroups button.on { background: var(--acc); border-color: var(--acc); color: var(--on-acc); }
  .egroups button { display: inline-flex; align-items: center; gap: 8px; }
  .sw3 { display: inline-flex; gap: 3px; }
  .sw3 i { width: 10px; height: 10px; border-radius: 3px; border: 1px solid var(--line); box-sizing: border-box; }
  .sw3:empty { display: none; }
  .echoices { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; padding: 2px; }
  .echoices.e2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .echoices.e4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .echoice { min-height: 42px; padding: 4px; background: var(--panel2); color: var(--text); border: 1px solid color-mix(in srgb, var(--line), var(--text) 25%); border-radius: var(--r-sm); font: inherit; cursor: pointer; }
  .echoice[aria-pressed=true] { outline: 2px solid var(--acc); outline-offset: 2px; }
  .echoice.elines { padding: 8px 10px; text-align: left; }
  .egaps { display: flex; flex-direction: column; height: 31px; margin-top: 6px; overflow: hidden; }
  .egaps i { flex: none; height: 3px; background: var(--mute); }
  .ecolor { display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0; cursor: pointer; }
  .ecolor small { display: block; font-size: var(--fs-sm); }
  input[type=color] { flex: none; width: 38px; height: 38px; padding: 2px; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--panel2); cursor: pointer; box-sizing: border-box; }
  .evalue { display: flex; align-items: center; gap: 10px; padding: 6px 0; border-top: 1px solid var(--row-line); }
  .reset { background: none; color: var(--acc); }
  .epick { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; min-height: 38px; border-top: 1px solid var(--row-line); cursor: pointer; }
  .epick > span:nth-child(2) { flex: 1; min-width: 90px; }
  .epick input { accent-color: var(--acc); width: 16px; height: 16px; margin: 0; }
  .echecks { border-top: 1px solid var(--line); padding-top: 14px; display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
  .echecks div { display: flex; justify-content: space-between; align-items: center; gap: 10px; align-self: stretch; }
  .sample { padding: 3px 10px; border-radius: var(--r-sm); border: 1px solid var(--line); }
  .ok { color: var(--ok-text); } .warn { color: var(--warn-text); }

  .pv { position: sticky; top: 0; background: var(--bg); color: var(--text); border: 1px solid var(--line); border-radius: 10px; padding: 20px; font-family: var(--font); font-size: var(--fs); display: flex; flex-direction: column; gap: 14px; }
  .phead, .pbtns, .inline { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .phead { justify-content: space-between; }
  .phead small { display: block; }
  .pbtn { background: none; border: 0; padding: 0; color: inherit; font: inherit; cursor: pointer; text-align: left; max-width: 100%; }
  .phead1 { font-size: 1.5em; font-weight: 700; }
  .plink { color: var(--acc); }
  .b1, .b2 { min-height: 34px; padding: 0 14px; font: inherit; cursor: pointer; border-radius: var(--r-sm); background: var(--panel2); color: var(--text); border: 1px solid var(--line); }
  .b1 { background: var(--acc); color: var(--on-acc); border-color: var(--acc); }
  .ptiles { display: flex; flex-wrap: wrap; gap: var(--tile-gap); }
  .ptiles section { flex: 1 1 240px; min-width: 0; box-sizing: border-box; background: var(--panel); border: 1px solid var(--line); border-radius: var(--r); padding: var(--tile-pad); }
  .ptiles h3 { margin: 0 0 8px; font-size: var(--tile-title); font-weight: 600; color: var(--mute); }
  .pguest { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; padding: var(--row-pad) 0; border-top: 1px solid var(--row-line); }
  .pguest .pbtn { flex: 999 1 140px; min-width: 0; }
  .pguest > span { flex: 1 1 90px; }
  .pwide { display: block; width: 100%; }
  svg { display: block; width: 100%; height: 120px; }
  path { fill: none; stroke-width: 2; vector-effect: non-scaling-stroke; }
</style>
