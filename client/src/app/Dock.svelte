<script lang="ts">
  // The console dock: tabs in one row, split into a grid of up to MAXG groups
  // (the side-by-side icon adds a column, the stacked icon a row; right-click
  // removes one),
  // a draggable separator per split, Tasks as a tab, a tab menu (pop out,
  // close, fit dock, full screen, lock resolution), maximize, and resizing
  // with limits.
  // See src/lib/consoles.svelte.ts.
  import { need } from '../lib/rights.svelte';
  import Obj from './Obj.svelte';
  import { flushSync, untrack } from 'svelte';
  import DockTasks from './DockTasks.svelte';
  import { dock, save, fixAct, select, move, removeConsole, setGrid, openConsole, consoleUrl, sideOf, MAXG, SEP, STRIP, type Console } from '../lib/consoles.svelte';
  import { cellSize, applyLock, popOut, termOf, hasEnded, PAD, SCROLLBAR } from '../lib/terminal';
  import { ask } from '../lib/confirm.svelte';
  import { route } from './router.svelte';
  import { KEEP_TIMES, closeText, keepLine, keepRequest, keepTime, KEEP_MARK, newKeep, rememberAgent } from '../lib/keep';
  import { agents, canStartAgent, endAgent, signedInAs, startAgent } from '../lib/agent.svelte';
  import { askInstall } from '../lib/agentask';
  import { phone } from '../lib/phone.svelte';
  import { appIcon, ICONS } from '../lib/appicon.svelte';
  import { inApp } from '../lib/inapp';
  import { CONSOLE_KEYS, keyText } from '../lib/consolekeys';

  import { awake, guests, isOff, nodes } from '../lib/cluster.svelte';

  const frames = new Map<string, HTMLIFrameElement>();

  // What Easyvisor types into a new shell once its prompt is there: first the
  // agent's line that makes it a kept shell, then the command it was opened
  // with, if any (Community scripts), without Enter, so the person reads it and
  // runs it.
  const typedIn = new WeakSet<HTMLIFrameElement>();
  function typeWhenReady(c: Console, f: HTMLIFrameElement) {
    if (typedIn.has(f) || (!c.run && !c.keep)) return;
    typedIn.add(f);
    const cmd = c.run;
    c.run = undefined;
    const until = Date.now() + 30000;
    /** When the agent's line was typed, and whether it was seen on the screen since. */
    let keeping = 0, seen = false, typed = !c.keep;
    const tick = () => {
      const t = termOf(f)?.term as any;
      if (t?.buffer && t.input) {
        const b = t.buffer.active;
        const line = b.getLine(b.baseY + b.cursorY)?.translateToString(true) ?? '';
        const prompt = /[#$]\s*$/.test(line);
        if (!typed) {
          if (prompt) { typed = true; keeping = Date.now(); t.input(keepLine(c.keep!), true); }
        } else {
          if (keeping) {
            let text = '';
            for (let i = Math.max(0, b.length - 60); i < b.length; i++) text += b.getLine(i)?.translateToString(true) ?? '';
            const there = text.includes(KEEP_MARK);
            seen ||= there;
            if (there && prompt) { // the agent didn't take over: this is a plain shell after all
              c.keep = undefined;
              rememberAgent(c.node, null);
              save();
              keeping = 0;
            } else if (!there && (seen || Date.now() - keeping > 2000)) keeping = 0;
          }
          if (!keeping && !cmd) return;
          if (!keeping && prompt) { t.input(cmd, true); t.focus?.(); return; }
        }
      }
      if (Date.now() < until) setTimeout(tick, 200);
    };
    setTimeout(tick, 800);
  }
  let paneBox = $state<HTMLDivElement | null>(null);
  let stripBox = $state<HTMLDivElement | null>(null);
  let vseps = $state<HTMLDivElement[]>([]);
  let stripWidths = $state<number[]>([]);
  let menu = $state<{ x: number; y: number; id: string; size: string } | null>(null);
  // Right-click on +: open a shell or console on any node, VM or container.
  let addMenu = $state<{ x: number; y: number; g: number } | null>(null);
  const byName = (a: { name?: string; node?: string }, b: { name?: string; node?: string }) => String(a.name ?? a.node).localeCompare(String(b.name ?? b.node));
  const vmList = $derived(guests().filter((x) => x.type === 'qemu').sort(byName));
  const ctList = $derived(guests().filter((x) => x.type === 'lxc').sort(byName));
  let dropOn = $state<number | null>(null);

  // On a phone a console takes the whole screen, or only its tab shows, and
  // there is one at a time. With none open there is no dock: Tasks is a page there.
  $effect(() => {
    if (!phone.on) { if (untrack(() => onPhone)) { dock.maxed = false; dock.min = false; } onPhone = false; return; }
    onPhone = true;
    dock.maxed = !dock.min && dock.open.length > 0;
  });
  let onPhone = $state(false);
  $effect(() => { void dock.min; untrack(save); });
  // Keys that phone keyboards don't have, for the terminal on screen.
  const typing = $derived(phone.on && dock.maxed ? dock.open.find((c) => c.kind !== 'kvm' && isOn(c.id)) : undefined);
  function press(k: string) {
    const t = typing && (termOf(frames.get(typing.id))?.term as any);
    t?.input?.(keyText(k, !!t.modes?.applicationCursorKeysMode), true);
  }

  const multi = $derived(dock.n > 1 && !dock.fs && !phone.on);
  const groupOf = (id: string) => (multi ? sideOf(id) ?? 0 : 0);
  const isOn = (id: string) => (dock.fs ? dock.fs === id : phone.on ? (dock.cur === 'tasks' ? dock.open.at(-1)?.id : dock.cur) === id : multi ? dock.act[sideOf(id) ?? 0] === id : dock.cur === id);
  const visibleTabs = (g: number) => [...(groupOf('tasks') === g && !phone.on ? ['tasks'] : []), ...dock.open.filter((c) => !c.popped && groupOf(c.id) === g).map((c) => c.id)];
  const labelOf = (id: string) => (id === 'tasks' ? 'Tasks' : dock.open.find((c) => c.id === id)?.label ?? '');

  // ---- sizes and limits ----
  const cell = () => cellSize(frames.values());
  const rowsPx = (n: number) => Math.ceil(n * cell().h + PAD);
  const colsPx = (n: number) => Math.ceil(n * cell().w + PAD + SCROLLBAR);
  const C = $derived(multi ? dock.cols : 1);
  const R = $derived(multi ? dock.rows : 1);
  const rcOf = (g: number) => ({ r: Math.floor(g / dock.cols), c: g % dock.cols });
  /** Grid lines: column c's panes at 2c+1 (separators between); row r's at
   *  3r+1, with a separator at 3r-1 and its tab strip at 3r (row 0's strips
   *  live in the top bar). */
  const area = (g: number) => { if (!multi) return 'grid-row:1;grid-column:1'; const { r, c } = rcOf(g); return `grid-row:${3 * r + 1};grid-column:${2 * c + 1}`; };
  const gridStyle = $derived(multi
    ? `grid-template-columns:${dock.csz.map((f) => `minmax(0,${f}fr)`).join(` ${SEP}px `)};grid-template-rows:${dock.rsz.map((f, r) => (r ? `${SEP}px auto ` : '') + `minmax(0,${f}fr)`).join(' ')}`
    : 'grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr)');
  const dockMin = (rows = R) => (rows > 1 ? rows * rowsPx(5) + (rows - 1) * (STRIP + SEP) : Math.ceil(cell().h) + 4);
  /** How many columns or rows fit at a fraction f of the minimum size. */
  const room = (axis: 'side' | 'stack', f = 1, h?: number) => {
    const W = paneBox?.clientWidth || innerWidth;
    const H = h ?? (dock.maxed ? paneBox?.clientHeight || innerHeight : innerHeight * 0.8);
    return axis === 'side' ? Math.floor((W + SEP) / (colsPx(40) * f + SEP)) : Math.floor((H + SEP + STRIP) / (rowsPx(5) * f + SEP + STRIP));
  };
  const height = $derived(dock.maxed ? innerHeight - 34 : dock.height);

  function addSplit(axis: 'side' | 'stack') {
    if (axis === 'side') {
      const cols = Math.min(dock.cols + 1, Math.max(2, room('side')));
      if (cols * dock.rows <= MAXG && cols > dock.cols) setGrid(cols, dock.rows);
    } else {
      const rows = Math.min(dock.rows + 1, Math.max(2, room('stack')));
      if (rows * dock.cols <= MAXG && rows > dock.rows) setGrid(dock.cols, rows);
      // Grow to fit the new row, but not while maximized: the size to go
      // back to stays what it was.
      if (!dock.maxed && dock.height < dockMin(dock.rows)) { dock.height = Math.min(dockMin(dock.rows), innerHeight * 0.8); save(); }
    }
  }
  function removeSplit(axis: 'side' | 'stack', e: MouseEvent) {
    e.preventDefault();
    if (axis === 'side' && dock.cols > 1) setGrid(dock.cols - 1, dock.rows);
    if (axis === 'stack' && dock.rows > 1) setGrid(dock.cols, dock.rows - 1);
  }

  // Collapsing when space runs out: more than 40% under the minimum drops to
  // what fits; the last step, from 2 to 1, waits until 60% under. Columns and
  // rows each on their own. `h` is the height to fit (the restored height
  // after maximize).
  function fit(h?: number) {
    const one = (n: number, axis: 'side' | 'stack') => {
      if (n > 2 && n > room(axis, 0.6, h)) { const f = room(axis, 1, h); return f < 2 && room(axis, 0.4, h) >= 2 ? 2 : Math.max(1, f); }
      if (n === 2 && room(axis, 0.4, h) < 2) return 1;
      return n;
    };
    const cols = one(dock.cols, 'side'), rows = one(dock.rows, 'stack');
    if (cols !== dock.cols || rows !== dock.rows) setGrid(cols, rows);
  }
  const onResize = () => !document.fullscreenElement && fit(dock.maxed ? undefined : Math.max(dock.height, innerHeight * 0.8));
  function toggleMax() {
    if (phone.on) { dock.min = !dock.min; return; }
    dock.maxed = !dock.maxed;
    dock.min = false;
    if (!dock.maxed) requestAnimationFrame(() => fit(dock.height));
  }

  // Line row 0's tab strips (in the top bar) up with the columns.
  $effect(() => {
    dock.csz; dock.cols; dock.fs; height; multi;
    requestAnimationFrame(() => {
      if (!stripBox || !multi || dock.cols < 2) { stripWidths = []; return; }
      const gr = stripBox.getBoundingClientRect();
      stripWidths = Array.from({ length: dock.cols }, (_, i) => {
        const left = i === 0 ? gr.left : vseps[i]?.getBoundingClientRect().right ?? gr.left;
        const right = i === dock.cols - 1 ? gr.right : vseps[i + 1]?.getBoundingClientRect().left ?? gr.right;
        return Math.max(40, right - left - 6);
      });
    });
  });

  // Locked resolutions follow the layout.
  $effect(() => {
    for (const c of dock.open) {
      const f = frames.get(c.id);
      if (f && c.lock !== undefined) applyLock(c, f);
    }
  });

  // ---- dragging: the dock's height, and the separators ----
  function gripDown(e: PointerEvent) {
    const y0 = e.clientY, h0 = dock.height;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    document.body.classList.add('ev-resizing');
    const mv = (ev: PointerEvent) => { dock.height = Math.max(dockMin(), Math.min(innerHeight * 0.8, h0 + (y0 - ev.clientY))); dock.min = false; };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); document.body.classList.remove('ev-resizing'); save(); };
    addEventListener('pointermove', mv);
    addEventListener('pointerup', up);
  }
  /** Drag the separator before column (or row) i. */
  function sepDown(axis: 'c' | 'r', i: number, e: PointerEvent) {
    e.preventDefault();
    const vert = axis === 'r';
    const sz = vert ? dock.rsz : dock.csz;
    const pos = (ev: PointerEvent) => (vert ? ev.clientY : ev.clientX);
    const box = vert ? (paneBox?.clientHeight ?? 0) - (dock.rows - 1) * (SEP + STRIP) : (paneBox?.clientWidth ?? 0) - (dock.cols - 1) * SEP;
    const sum = sz.reduce((x, y) => x + y, 0);
    const a0 = (box * sz[i - 1]) / sum, b0 = (box * sz[i]) / sum, start = pos(e), tot = sz[i - 1] + sz[i];
    const mn = vert ? rowsPx(5) : colsPx(40);
    document.body.classList.add('ev-resizing');
    const mv = (ev: PointerEvent) => {
      const x = Math.max(mn, Math.min(a0 + b0 - mn, a0 + pos(ev) - start));
      sz[i - 1] = (tot * x) / (a0 + b0);
      sz[i] = tot - sz[i - 1];
    };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); document.body.classList.remove('ev-resizing'); save(); };
    addEventListener('pointermove', mv);
    addEventListener('pointerup', up);
  }

  // ---- tabs ----
  function drop(g: number, e: DragEvent) {
    dropOn = null;
    const id = e.dataTransfer?.getData('text/ev-console');
    if (id) { e.preventDefault(); move(id, g); }
  }
  async function close(id: string, ended = false) {
    const c = dock.open.find((x) => x.id === id);
    if (!c) return;
    if (!ended && !hasEnded(frames.get(id)) && !(await ask({ level: 'quick', title: `Close ${c.label}?`, body: c.kind === 'shell' ? closeText(c.keep, c.node) : 'The session ends and anything running in it stops.', ok: 'Close',
      alt: c.keep && (c.keep.secs || c.keep.wait) ? { label: 'End it now', run: () => endKept(c) } : undefined }))) return;
    frames.delete(id);
    removeConsole(id);
  }
  /** Tell the agent something about a kept shell, through its own window. */
  function tellAgent(c: Console, r: Parameters<typeof keepRequest>[0]) {
    const t = termOf(frames.get(c.id))?.term as any;
    t?.input?.(keepRequest(r), false);
    return !!t?.input;
  }
  /** The tab closes when the shell reports its end; if that never comes, after a while. */
  function endKept(c: Console) {
    if (tellAgent(c, { end: true })) setTimeout(() => close(c.id, true), 8000);
    else close(c.id, true);
  }
  /** What happens to a shell after its window closes. */
  async function setKeep(c: Console, o: { secs?: number; wait?: boolean }) {
    if (c.keep) {
      Object.assign(c.keep, o);
      save();
      tellAgent(c, { secs: c.keep.secs, wait: c.keep.wait });
      return;
    }
    // A shell that is already open can't be handed to the agent, so this opens another one.
    const node = c.node, keep = newKeep(o);
    if (!canStartAgent()) return ask({ level: 'block', title: "This shell can't be kept", body: `Easyvisor's agent keeps shells open, and only root@pam can start it. You're signed in as ${signedInAs()}.` });
    const ran = !!agents[node];
    let asked = false;
    try {
      const install = askInstall(node, 'open a new shell');
      if (!(await startAgent(node, (need, found) => { asked = true; return install(need, found); }))) return;
      if (!ran) endAgent(node);
    } catch (e) { return ask({ level: 'block', title: "Couldn't start the agent", body: (e as Error).message }); }
    if (!asked && !(await ask({ level: 'quick', title: 'Open a new shell for this?', ok: 'Open a new shell', body: `${c.label} was opened without Easyvisor's agent, so it always ends when you close it. A new shell can stay. This one stays open next to it.` }))) return;
    openConsole({ kind: 'shell', node, keep }, multi ? c.side : undefined);
  }
  const noShell = (node: string) => need('Sys.Console', `/nodes/${node}`);
  /** A shell on the node of this page or the first one that isn't off; when the user may not have one, the list of what they may open. */
  function newShell(g: number, e: MouseEvent) {
    const [kind, id] = route.path.split('/');
    const on = awake();
    const node = kind === 'node' ? id : on.find((n) => !noShell(n)) ?? on[0];
    if (node && noShell(node)) return openAddMenu(g, e);
    if (!node) return ask({ level: 'block', title: 'No node to open a shell on', body: 'Every node is offline.' });
    openConsole({ kind: 'shell', node }, multi ? g : undefined);
  }

  function openAddMenu(g: number, e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    menu = null;
    sub = null;
    addMenu = { x: e.clientX, y: e.clientY, g };
  }
  function addPick(c: { kind: 'shell' | 'kvm' | 'lxc'; node: string; vmid?: number; label?: string }) {
    const g = addMenu?.g ?? 0;
    addMenu = null;
    openConsole(c, multi ? g : undefined);
  }

  // Full screen: the console's own pane goes full screen through the browser.
  // The dock's layout and size don't change underneath, and window resizes
  // while it's full screen are ignored, so Esc puts it back exactly as it was.
  function fullScreen(c: Console) {
    select(c.id);
    dock.fs = null;
    flushSync();
    const pane = frames.get(c.id)?.parentElement;
    pane?.requestFullscreen?.().then(() => frames.get(c.id)?.contentWindow?.focus()).catch(() =>
      ask({ level: 'block', title: "Couldn't go full screen", body: 'The browser refused. Try again from the tab menu.' }));
  }

  // Submenus open on hover but close only after a short pause, so moving the
  // mouse diagonally over a neighbouring item on the way doesn't shut them.
  // Switching to a neighbouring submenu also waits a moment.
  let sub = $state<string | null>(null);
  let subTimer: ReturnType<typeof setTimeout> | undefined;
  function subEnter(key: string) {
    clearTimeout(subTimer);
    if (sub === null) sub = key;
    else if (sub !== key) subTimer = setTimeout(() => (sub = key), 250);
  }
  function subLeave() {
    clearTimeout(subTimer);
    subTimer = setTimeout(() => (sub = null), 500);
  }
  function subHold() { clearTimeout(subTimer); }

  /** Near the top of the window (a maximized dock) a menu opens downwards. */
  const isHigh = (y: number) => y < innerHeight / 2;
  function openMenu(id: string, e: MouseEvent) {
    sub = null;
    addMenu = null;
    e.preventDefault();
    const t = termOf(frames.get(id))?.term;
    menu = { x: e.clientX, y: e.clientY, id, size: t ? `${t.cols}×${t.rows}` : '' };
  }
  function menuPick(what: string) {
    if (!menu) return;
    const c = dock.open.find((x) => x.id === menu!.id);
    const size = menu.size;
    menu = null;
    if (!c) return;
    if (what === 'close') return close(c.id);
    if (what === 'full') return fullScreen(c);
    if (what === 'fs') { dock.fs = dock.fs === c.id ? null : c.id; dock.cur = c.id; dock.act[c.side] = c.id; return; }
    if (what === 'pop') return pop(c);
    if (what === 'lock:off') c.lock = null;
    else if (what.startsWith('keep:')) { setKeep(c, what === 'keep:wait' ? { wait: !c.keep?.wait } : { secs: Number(what.slice(5)) }); return; }
    else if (what === 'lock:cur' && size) { const [w, h] = size.split('×').map(Number); c.lock = { cols: w, rows: h }; }
    else if (what.startsWith('lock:')) { const [w, h] = what.slice(5).split('x').map(Number); c.lock = { cols: w, rows: h }; }
    save();
  }

  function pop(c: Console) {
    const f = frames.get(c.id);
    if (!f) return;
    const r = popOut(c, f, consoleUrl(c), async (toDock) => {
      if (!dock.open.some((x) => x.id === c.id)) return;
      c.popped = false;
      if (toDock === false || (toDock === null && (await ask({ level: 'quick', title: `You closed the window for ${c.label}. ${c.keep ? 'Close it here too?' : 'End this console session?'}`, body: `${c.keep ? closeText(c.keep, c.node) + ' ' : ''}Cancel puts it back in the dock, still connected.`, ok: c.keep ? 'Close' : 'End session' })))) close(c.id, true);
      else { fixAct(); select(c.id); }
    });
    if (r === 'blocked') return ask({ level: 'block', title: 'The pop-out window was blocked', body: 'Allow pop-ups for this site and try again.' });
    if (r === 'new') return close(c.id, true);
    c.popped = true;
    fixAct();
  }

  // A console's websocket closed (exit, or the node went away): the watcher
  // in the console page reports it, and the tab closes by itself.
  function onMessage(e: MessageEvent) {
    if (e.origin !== location.origin || e.data?.type !== 'easyvisor-console-closed' || !e.data.opened) return;
    for (const [id, f] of frames) if (f.contentWindow === e.source) close(id, true);
  }

  const lockSizes: [number, number, string][] = [[80, 24, 'classic'], [100, 30, ''], [120, 40, ''], [132, 43, '']];
  const ICON = {
    side: 'M1.5 2.5h5.5v11H1.5zM9 2.5h5.5v11H9z',
    stack: 'M2.5 1.5h11V7h-11zM2.5 9h11v5.5h-11z',
  };
</script>

<svelte:window onresize={onResize} onmessage={onMessage} onclick={() => { menu = null; addMenu = null; }} onkeydown={(e) => { if (e.key === 'Escape') { menu = null; addMenu = null; dock.fs = null; } }} />

<div id="evdock" class:phone={phone.on} class:none={phone.on && !dock.open.length} bind:offsetHeight={dock.px} class:maxed={dock.maxed} class:min={dock.min} style="--dockh:{height}px">
  {#if !dock.maxed && !phone.on}<div class="grip" role="separator" aria-orientation="horizontal" title="Drag to resize · double-click to reset" onpointerdown={gripDown} ondblclick={() => { dock.height = 260; save(); }}></div>{/if}
  <div class="tabs">
    {#if dock.maxed && !phone.on}<div class="logo"><img src={ICONS[appIcon.name]} alt="" /></div>{/if}
    <div class="strips" bind:this={stripBox}>
      {#each Array.from({ length: C }, (_, i) => i) as g (g)}
        {@render strip(g, stripWidths[g])}
      {/each}
    </div>
    {#if dock.fs}<button class="tab warn" onclick={() => (dock.fs = null)}>Exit fit dock</button>{/if}
    {#each phone.on ? [] : ['side', 'stack'] as const as m (m)}
      {@const cnt = m === 'side' ? dock.cols : dock.rows}
      <button class="tab ico" class:on={cnt > 1} title="{m === 'side' ? 'Add a column' : 'Add a row'} · right-click to remove one" onclick={() => addSplit(m)} oncontextmenu={(e) => removeSplit(m, e)}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d={ICON[m]} stroke-linejoin="round" /></svg>{#if cnt > 1}<sup>{cnt}</sup>{/if}
      </button>
    {/each}
    <button class="tab ico" title={phone.on ? (dock.min ? 'Show' : 'Minimize') : dock.maxed ? 'Restore size' : 'Maximize'} onclick={toggleMax}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">{#if dock.maxed}<rect x="2.5" y="6.5" width="11" height="7" rx="1.2" /><path d="M2.5 9.5h11" />{:else}<rect x="2.5" y="2.5" width="11" height="11" rx="1.2" /><path d="M2.5 5.5h11" />{/if}</svg>
    </button>
    {#if !dock.maxed && !phone.on}<button class="tab ico" title={dock.min ? 'Show' : 'Minimize'} onclick={() => (dock.min = !dock.min)}>▁</button>{/if}
  </div>

  <div class="panes" style={gridStyle} bind:this={paneBox}>
    {#if multi}
      {#each Array.from({ length: dock.cols }, (_, i) => i).slice(1) as c (c)}
        <div class="sep v" style="grid-column:{2 * c};grid-row:1 / -1" bind:this={vseps[c]} role="separator" title="Drag to resize · double-click to even out" onpointerdown={(e) => sepDown('c', c, e)} ondblclick={() => { dock.csz = Array(dock.cols).fill(1 / dock.cols); save(); }}></div>
      {/each}
      {#each Array.from({ length: dock.rows }, (_, i) => i).slice(1) as r (r)}
        <div class="sep h" style="grid-row:{3 * r - 1};grid-column:1 / -1" role="separator" title="Drag to resize · double-click to even out" onpointerdown={(e) => sepDown('r', r, e)} ondblclick={() => { dock.rsz = Array(dock.rows).fill(1 / dock.rows); save(); }}></div>
        {#each Array.from({ length: dock.cols }, (_, i) => i) as c (c)}<div class="mid" style="grid-row:{3 * r};grid-column:{2 * c + 1}">{@render strip(r * dock.cols + c)}</div>{/each}
      {/each}
      {#each Array.from({ length: dock.n }, (_, i) => i) as g (g)}
        {#if !dock.act[g]}<div class="empty" style={area(g)}>Drag a tab here</div>{/if}
      {/each}
    {/if}
    <div data-group={groupOf('tasks')} class="pane tasks" style="{area(groupOf('tasks'))};display:{isOn('tasks') ? '' : 'none'}"><DockTasks /></div>
    {#each dock.open as c (c.id)}
      <div data-group={groupOf(c.id)} class="pane" style="{area(groupOf(c.id))};display:{isOn(c.id) && !c.popped ? '' : 'none'}">
        <iframe title={c.label} src={consoleUrl(c)} allow="clipboard-read; clipboard-write" style="min-height:{c.lock ? 0 : rowsPx(5)}px"
          {@attach (f: HTMLIFrameElement) => { frames.set(c.id, f); untrack(() => typeWhenReady(c, f)); return () => { if (frames.get(c.id) === f) frames.delete(c.id); }; }}></iframe>
      </div>
    {/each}
  </div>
  {#if typing}<div class="keys" role="toolbar" aria-label="Keys">
    {#each CONSOLE_KEYS as [k, label, title] (k)}<button {title} aria-label={title} onpointerdown={(e) => e.preventDefault()} onmousedown={(e) => e.preventDefault()} onclick={() => press(k)}>{label}</button>{/each}
  </div>{/if}
</div>

{#snippet strip(g: number, width?: number)}
  <div class="cg" class:drop={dropOn === g} style={width ? `flex:0 0 ${width}px` : 'flex:1 1 0'} role="tablist" tabindex="-1"
    ondragover={(e) => { if (e.dataTransfer?.types.includes('text/ev-console')) { e.preventDefault(); dropOn = g; } }} ondragleave={() => (dropOn = null)} ondrop={(e) => drop(g, e)}
    onwheel={(e) => { const el = e.currentTarget; if (el.scrollWidth > el.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { el.scrollLeft += e.deltaY; e.preventDefault(); } }}>
    {#each visibleTabs(g) as id (id)}
      {@const c = dock.open.find((x) => x.id === id)}
      <div class="tab" class:on={isOn(id)} role="tab" tabindex="0" aria-selected={isOn(id)} draggable={!phone.on}
        ondragstart={(e) => { e.dataTransfer?.setData('text/ev-console', id); }} onclick={() => select(id)} onkeydown={(e) => e.key === 'Enter' && select(id)}
        oncontextmenu={(e) => id !== 'tasks' && openMenu(id, e)}
        title={c ? `${c.label}${c.lock ? ` · locked ${c.lock.cols}×${c.lock.rows}` : ''}` : 'Tasks'}>
        {labelOf(id)}{#if c?.lock}<span class="lk">{c.lock.cols}×{c.lock.rows}</span>{/if}
        {#if c}<span class="tx" role="button" tabindex="-1" title="Close" onclick={(e) => { e.stopPropagation(); close(id); }} onkeydown={() => {}}>×</span>{/if}
      </div>
    {/each}
    <button class="tab plus" title="New shell · right-click to pick a node, VM or container" onclick={(e) => newShell(g, e)} oncontextmenu={(e) => openAddMenu(g, e)}>+</button>
  </div>
{/snippet}

{#if menu}
  {@const c = dock.open.find((x) => x.id === menu!.id)}
  <div class="evmenu" class:down={isHigh(menu.y)} role="menu" tabindex="-1" style="left:{Math.min(menu.x, innerWidth - 230)}px;{isHigh(menu.y) ? `top:${menu.y}px` : `bottom:${innerHeight - menu.y}px`}" onclick={(e) => e.stopPropagation()} onkeydown={() => {}}>
    {#if !inApp}<button role="menuitem" onclick={() => menuPick('pop')}><span>Pop out</span><small>own window</small></button>{/if}
    <button role="menuitem" onclick={() => menuPick('close')}><span>Close</span></button>
    {#if !phone.on}<button role="menuitem" onclick={() => menuPick('fs')}><span>{dock.fs === menu.id ? 'Exit fit dock' : 'Fit dock'}</span><small>fills the dock</small></button>{/if}
    {#if !phone.on}<button role="menuitem" onclick={() => menuPick('full')}><span>Full screen</span><small>Esc to leave</small></button>{/if}
    {#if c?.kind === 'shell'}
      {@const k = c.keep}
      <div class="evsub" class:left={menu.x > innerWidth - 470} class:open={sub === 'keep'} role="none" onmouseenter={() => subEnter('keep')} onmouseleave={subLeave}>
        <button role="menuitem" aria-haspopup="menu" title={closeText(k, c.node)} onclick={() => { clearTimeout(subTimer); sub = 'keep'; }}><span>After closing</span><small>{!k?.secs ? (k?.wait ? 'end after its task' : 'end') : `end after ${k.secs === 900 ? '15 min' : keepTime(k.secs)}`} ▸</small></button>
        <div class="evmenu subm" role="menu" tabindex="-1" style="min-width:250px" onmouseenter={subHold}>
          {#each KEEP_TIMES as [secs, name], i (secs)}
            <button role="menuitemradio" aria-checked={k ? k.secs === secs : !secs} onclick={() => menuPick(`keep:${secs}`)}><span>{(k ? k.secs === secs : !secs) ? '✓ ' : ''}{secs ? 'End after ' + name : 'End immediately'}</span><small>{i ? '' : 'default'}</small></button>
          {/each}
          <button role="menuitemcheckbox" class="line" aria-checked={!!k?.wait} title="A task is anything started in the shell that is still running" onclick={() => menuPick('keep:wait')}><span>Only when no task is running</span><small>{k?.wait ? 'on' : 'off'}</small></button>
        </div>
      </div>
    {/if}
    <div class="evsub" class:left={menu.x > innerWidth - 470} class:open={sub === 'lock'} role="none" onmouseenter={() => subEnter('lock')} onmouseleave={subLeave}>
      <button role="menuitem" aria-haspopup="menu" title="Click to unlock; pick a size from the list" onclick={() => { if (phone.on) { clearTimeout(subTimer); sub = 'lock'; } else menuPick('lock:off'); }}><span>Lock resolution</span><small>{c?.lock ? `${c.lock.cols}×${c.lock.rows}` : 'off'} ▸</small></button>
      <div class="evmenu subm" role="menu" tabindex="-1" onmouseenter={subHold}>
        {#if c?.lock}<button role="menuitem" onclick={() => menuPick('lock:off')}><span>Unlock</span><small>{c.lock.cols}×{c.lock.rows}</small></button>{/if}
        <button role="menuitem" onclick={() => menuPick('lock:off')}><span>{c?.lock ? '' : '✓ '}Follow the window</span></button>
        {#if menu.size}<button role="menuitem" onclick={() => menuPick('lock:cur')}><span>Current size</span><small>{menu.size}</small></button>{/if}
        {#each lockSizes as [w, h, note] (w)}
          <button role="menuitem" onclick={() => menuPick(`lock:${w}x${h}`)}><span>{c?.lock?.cols === w && c?.lock?.rows === h ? '✓ ' : ''}{w}×{h}</span><small>{note}</small></button>
        {/each}
      </div>
    </div>
  </div>
{/if}

{#if addMenu}
  {@const groups = [
    { label: 'Nodes', items: nodes().slice().sort(byName).map((n) => ({ name: n.node!, no: noShell(n.node!), sub: isOff(n) ? 'offline' : n.status === 'online' ? 'shell' : 'state unknown', ok: !isOff(n), c: { kind: 'shell' as const, node: n.node! } })) },
    { label: 'VMs', items: vmList.map((v) => ({ name: v.name ?? String(v.vmid), id: v.vmid, no: need('VM.Console', `/vms/${v.vmid}`), sub: v.status === 'running' ? v.node! : 'stopped', ok: v.status === 'running', c: { kind: 'kvm' as const, node: v.node!, vmid: v.vmid, label: v.name } })) },
    { label: 'Containers', items: ctList.map((v) => ({ name: v.name ?? String(v.vmid), id: v.vmid, no: need('VM.Console', `/vms/${v.vmid}`), sub: v.status === 'running' ? v.node! : 'stopped', ok: v.status === 'running', c: { kind: 'lxc' as const, node: v.node!, vmid: v.vmid, label: v.name } })) },
  ]}
  <div class="evmenu" class:down={isHigh(addMenu.y)} role="menu" tabindex="-1" style="left:{Math.min(addMenu.x, innerWidth - 230)}px;{isHigh(addMenu.y) ? `top:${addMenu.y}px` : `bottom:${innerHeight - addMenu.y}px`}" onclick={(e) => e.stopPropagation()} onkeydown={() => {}}>
    <div class="h">Open on</div>
    {#each groups as grp (grp.label)}
      <div class="evsub" class:left={addMenu.x > innerWidth - 470} class:open={sub === grp.label} role="none" onmouseenter={() => subEnter(grp.label)} onmouseleave={subLeave}>
        <button role="menuitem" aria-haspopup="menu" onclick={() => { clearTimeout(subTimer); sub = grp.label; }}><span>{grp.label}</span><small>{grp.items.length} ▸</small></button>
        <div class="evmenu subm" role="menu" tabindex="-1" onmouseenter={subHold}>
          {#each grp.items as it ((it as any).id ?? it.name)}
            <button role="menuitem" disabled={!it.ok || !!it.no} title={it.no || (it.ok ? '' : `${it.name} is ${it.sub}`)} onclick={() => addPick(it.c)}><span>{#if 'id' in it}<Obj vmid={it.id} label={it.name} id="adv" />{:else}<Obj node={it.name} />{/if}</span><small>{it.sub}</small></button>
          {:else}<div class="h">none that you can see</div>{/each}
        </div>
      </div>
    {/each}
  </div>
{/if}

<style>
  #evdock { position: fixed; left: 0; right: 0; bottom: 0; z-index: 40; background: var(--bg); border-top: 1px solid var(--line); }
  #evdock.maxed { top: 0; z-index: 45; }
  #evdock.phone { bottom: var(--bnav-h); }
  #evdock.phone.none { display: none; }
  #evdock.phone.maxed { bottom: 0; display: flex; flex-direction: column; }
  #evdock.phone.maxed .panes { flex: 1; height: auto; min-height: 0; }
  .phone .tab { padding: 8px 12px; }
  .phone .tab .tx { padding: 6px; margin: 0 -8px 0 2px; }
  .phone:not(.maxed) .panes { display: none; }
  .keys { display: flex; gap: 4px; padding: 5px 6px; overflow-x: auto; background: var(--panel); scrollbar-width: none; }
  .keys button { flex: 1 0 auto; min-width: 38px; height: 36px; padding: 0 8px; background: var(--panel2); border: 1px solid var(--line); border-radius: var(--r-sm); color: var(--text); font: 13px var(--font-mono); }
  :global(.ev-root.phone) .evmenu { max-height: 80vh; overflow-y: auto; }
  :global(.ev-root.phone) .evmenu button { padding: 11px 10px; }
  .grip { height: 6px; margin-top: -3px; cursor: ns-resize; }
  .tabs { display: flex; align-items: flex-end; padding: 4px 8px 0; background: var(--panel); }
  .logo img { display: block; width: 18px; height: 18px; margin: 0 8px 5px 0; }
  .strips { display: flex; flex: 1; min-width: 0; gap: 6px; }
  .cg { display: flex; gap: 2px; min-width: 0; overflow-x: auto; overflow-y: hidden; align-items: flex-end; scrollbar-width: thin; scrollbar-color: #ffffff22 transparent; }
  .cg.drop { background: #1f6feb22; border-radius: 6px 6px 0 0; }
  .tab { flex: none; white-space: nowrap; padding: 5px 12px; border-radius: 6px 6px 0 0; cursor: pointer; color: var(--mute); font: 12px system-ui, sans-serif; background: none; border: 0; }
  .tab.on { background: var(--bg); color: var(--text); box-shadow: inset 0 -2px 0 var(--acc); }
  .tab .tx { margin-left: 6px; opacity: 0.55; }
  .tab .tx:hover { opacity: 1; }
  .tab .lk { margin-left: 5px; font-size: 10px; color: var(--mute); }
  .tab.plus { font-size: 17px; line-height: 17px; padding: 5px 14px; background: #ffffff0d; }
  .tab.plus:hover { color: var(--text); background: #ffffff1a; }
  .tab.ico { display: flex; align-items: center; padding: 5px 8px; }
  .tab.ico.on { color: var(--acc); }
  .tab.ico sup { font-size: 9px; margin-left: 1px; }
  .tab.warn { color: var(--warn); }
  .panes { display: grid; height: var(--dockh); }
  .min .panes { display: none; }
  .pane { min-width: 0; min-height: 0; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; background: #000; overflow: hidden; }
  .pane.tasks { background: var(--bg); justify-content: flex-start; align-items: stretch; overflow: auto; }
  .pane:fullscreen { justify-content: center; }
  .pane iframe { width: 100%; height: 100%; flex: none; border: 0; background: #000; }
  .sep { background: var(--line); z-index: 1; }
  .sep.v { cursor: col-resize; }
  .sep.h { cursor: row-resize; }
  .sep:hover { background: var(--acc); }
  .mid { display: flex; min-width: 0; background: var(--panel); padding: 2px 8px 0; }
  .line { border-top: 1px solid var(--line); }
  .empty { display: flex; align-items: center; justify-content: center; color: var(--mute); font-size: 13px; }
  :global(body.ev-resizing iframe) { pointer-events: none; }
  .evmenu { position: fixed; z-index: 80; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 4px; width: 220px; box-shadow: 0 8px 24px #0008; font-size: 13px; }
  .evmenu button { display: flex; width: 100%; justify-content: space-between; gap: 12px; padding: 6px 10px; border-radius: 5px; cursor: pointer; background: none; border: 0; color: var(--text); font: inherit; text-align: left; }
  .evmenu button:hover { background: var(--hover); }
  .evmenu small { color: var(--mute); }
  .evmenu .h { color: var(--mute); font-size: 11px; padding: 4px 10px; }
  .evmenu button:disabled { opacity: 0.45; cursor: default; }
  .evmenu button:disabled:hover { background: none; }
  .evsub { position: relative; }
  .subm { display: none; position: absolute; left: 100%; bottom: -4px; margin-left: 2px; max-height: 60vh; overflow-y: auto; }
  .down .subm { bottom: auto; top: -4px; }
  .evsub.left .subm { left: auto; right: 100%; margin: 0 2px 0 0; }
  .evsub.open > .subm { display: block; }
  /* no room beside the menu on a phone: the list opens under its line */
  :global(.ev-root.phone) .evsub > .subm { position: static; width: auto; min-width: 0 !important; margin: 0; box-shadow: none; }
</style>
