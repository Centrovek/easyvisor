// Reaching into a stock console iframe (same origin): character size, locked
// resolution, and popping a live session out into its own window.
import type { Console } from './consoles.svelte';

type TermWin = Window & {
  term?: { cols: number; rows: number; options: any; buffer: any; write: (d: any, cb?: () => void) => void; resize: (c: number, r: number) => void };
  socket?: WebSocket;
  FitAddon?: { FitAddon: { prototype: any } };
  __evLock?: { cols: number; rows: number } | null;
};

export const PAD = 12;
/** xterm keeps room for its scrollbar, about two columns, unless locked. */
export const SCROLLBAR = 18;

export function termOf(f: HTMLIFrameElement | null | undefined): TermWin | null {
  try {
    const w = f?.contentWindow as TermWin | null;
    return w && w.term ? w : null;
  } catch {
    return null;
  }
}

/** What a console says when its shell has ended. A shell on another node goes through ssh, which adds its own line. */
export const ENDED = /logout\s*(Connection to \S+ closed\.\s*)?$/;

/** Has the shell in this console ended, with only its window left? */
export function hasEnded(f: HTMLIFrameElement | null | undefined): boolean {
  const b = termOf(f)?.term?.buffer?.active;
  if (!b) return false;
  const lines: string[] = [];
  for (let i = Math.max(0, b.baseY + b.cursorY - 6); i <= b.baseY + b.cursorY; i++) lines.push(b.getLine(i)?.translateToString(true) ?? '');
  return ENDED.test(lines.join('\n'));
}

/** Size of one character cell, measured from any live terminal. */
export function cellSize(frames: Iterable<HTMLIFrameElement>): { w: number; h: number } {
  for (const f of frames) {
    const w = termOf(f);
    const s = w?.document.querySelector('.xterm-screen') as HTMLElement | null;
    if (w?.term && s?.offsetWidth && s.offsetHeight) return { w: s.offsetWidth / w.term.cols, h: s.offsetHeight / w.term.rows };
  }
  return { w: 8.4, h: 17 };
}

const LOCKCSS = '.xterm .scrollbar,.xterm .xterm-scrollable-element>.scrollbar{display:none!important}.xterm-viewport{overflow:hidden!important}.xterm-viewport::-webkit-scrollbar{display:none}';

/**
 * Apply or clear a locked resolution inside a console iframe: the fit addon
 * is told to keep the locked size, the scrollbar is hidden, and the iframe is
 * sized to the character grid exactly. Returns false if the terminal isn't
 * ready yet.
 */
export function applyLock(c: Console, f: HTMLIFrameElement): boolean {
  const w = termOf(f);
  if (!w?.term || !w.FitAddon) return false;
  const P = w.FitAddon.FitAddon.prototype;
  if (!P.__ev) {
    const orig = P.proposeDimensions;
    P.proposeDimensions = function () {
      return w.__evLock ? { cols: w.__evLock.cols, rows: w.__evLock.rows } : orig.call(this);
    };
    P.__ev = 1;
  }
  const d = w.document;
  let css = d.getElementById('ev-lock');
  if (c.lock) {
    w.__evLock = c.lock;
    if (!css) {
      css = d.createElement('style');
      css.id = 'ev-lock';
      css.textContent = LOCKCSS;
      d.head.appendChild(css);
    }
    if (w.term.cols !== c.lock.cols || w.term.rows !== c.lock.rows) w.term.resize(c.lock.cols, c.lock.rows);
    const sc = d.querySelector('.xterm-screen') as HTMLElement | null;
    if (!sc) return false;
    const r = sc.getBoundingClientRect();
    f.style.width = Math.ceil(r.width + 2 * r.left) + 'px';
    f.style.height = Math.ceil(r.height + 2 * r.top) + 'px';
  } else if (w.__evLock) {
    w.__evLock = null;
    css?.remove();
    f.style.width = '';
    f.style.height = '';
    setTimeout(() => w.dispatchEvent(new Event('resize')), 50);
  }
  return true;
}

/**
 * Pop a console out into its own window, keeping the dock's connection: the
 * window gets its own xterm, output goes to both, typing and the window's
 * size go through the one connection. `onClosed(toDock)` runs when the window
 * closes: toDock is true for "Back to dock", false when the user chose to end
 * the session in the window's "Leave site?" box, null when the browser closed
 * it without asking (then the caller should ask).
 *
 * noVNC (VM) consoles can't be shared this way; returns 'new' after opening a
 * fresh session in a window instead.
 */
export function popOut(c: Console, f: HTMLIFrameElement, url: string, onClosed: (toDock: boolean | null) => void): 'shared' | 'new' | 'blocked' {
  const iw = termOf(f);
  const feat = c.lock ? `width=${Math.ceil(c.lock.cols * 9 + PAD)},height=${Math.ceil(c.lock.rows * 20 + PAD)}` : 'width=900,height=600';
  if (!iw || !iw.socket) {
    const w = window.open(url, 'ev-' + c.id, feat);
    return w ? 'new' : 'blocked';
  }
  const w = window.open('', 'ev-' + c.id, feat) as (Window & { Terminal?: any; FitAddon?: any }) | null;
  if (!w) return 'blocked';
  const o = location.origin;
  w.document.write(`<!doctype html><html><head><title></title><link rel="stylesheet" href="${o}/xtermjs/xterm.css"><style>html,body{margin:0;height:100%;background:#000;overflow:hidden}#t{position:absolute;inset:4px}.xterm .xterm-scrollable-element>.scrollbar.vertical.invisible{opacity:1!important;pointer-events:auto!important}.xterm .xterm-scrollable-element>.scrollbar.vertical{background:#ffffff0a}</style></head><body><div id="t"></div><script src="${o}/xtermjs/xterm.js"><\/script><script src="${o}/xtermjs/addon-fit.js"><\/script></body></html>`);
  w.document.close();
  let tries = 0;
  let toDock = false;
  let asked = false;
  const boot = () => {
    if (w.closed) return onClosed(null);
    if (!w.Terminal || !w.FitAddon || !w.document.getElementById('t')) {
      if (++tries < 100) { setTimeout(boot, 100); return; }
      w.close(); // xterm.js didn't load: back to the dock
      return onClosed(true);
    }
    w.document.title = c.label + ' · Easyvisor';
    const op = iw.term!.options;
    const t = new w.Terminal({ fontFamily: op.fontFamily, fontSize: op.fontSize, letterSpacing: op.letterSpacing, lineHeight: op.lineHeight, theme: op.theme, scrollback: op.scrollback, cursorBlink: true });
    const fit = new w.FitAddon.FitAddon();
    t.loadAddon(fit);
    t.open(w.document.getElementById('t'));
    // what's on screen right now
    const b = iw.term!.buffer.active;
    const lines: string[] = [];
    for (let i = 0; i < b.length; i++) lines.push(b.getLine(i).translateToString(true));
    while (lines.length && !lines[lines.length - 1]) lines.pop();
    t.write(lines.join('\r\n'));
    const origWrite = iw.term!.write;
    iw.term!.write = function (d: any, cb?: () => void) {
      try { t.write(d); } catch { /* window gone */ }
      return origWrite.call(this, d, cb);
    };
    t.onData((d: string) => { try { iw.socket!.send('0:' + unescape(encodeURIComponent(d)).length + ':' + d); } catch { /* closed */ } });
    let sz: () => void;
    if (c.lock) {
      // Locked: the terminal keeps the locked size and the window is held to fit it.
      t.resize(c.lock.cols, c.lock.rows);
      try { iw.socket!.send('1:' + c.lock.cols + ':' + c.lock.rows + ':'); } catch { /* closed */ }
      const ns = w.document.createElement('style');
      ns.textContent = LOCKCSS;
      w.document.head.appendChild(ns);
      const fitWin = () => {
        const sc = w.document.querySelector('#t .xterm-screen') as HTMLElement | null;
        if (!sc) return;
        const dw = sc.offsetWidth + 8 - w.innerWidth, dh = sc.offsetHeight + 8 - w.innerHeight;
        if (Math.abs(dw) > 2 || Math.abs(dh) > 2) try { w.resizeBy(dw, dh); } catch { /* not allowed */ }
      };
      sz = fitWin;
      setTimeout(fitWin, 80);
    } else {
      sz = () => { try { fit.fit(); iw.socket!.send('1:' + t.cols + ':' + t.rows + ':'); } catch { /* closed */ } };
      setTimeout(sz, 50);
    }
    w.addEventListener('resize', sz);
    t.focus();
    // "Back to dock", and the browser's own "Leave site?" box on close (no
    // custom wording allowed; it only shows once the user has used the window).
    const bd = w.document.createElement('button');
    bd.textContent = '⤓ Back to dock';
    bd.title = 'Return this console to the Easyvisor dock, still connected';
    bd.style.cssText = 'position:fixed;top:6px;right:22px;z-index:9;font:12px sans-serif;padding:3px 9px;border-radius:6px;border:1px solid #ffffff33;background:#171c23cc;color:#c9d1d9;cursor:pointer;opacity:.35';
    bd.onmouseenter = () => (bd.style.opacity = '1');
    bd.onmouseleave = () => (bd.style.opacity = '.35');
    bd.onclick = () => { toDock = true; w.close(); };
    w.document.body.appendChild(bd);
    w.addEventListener('beforeunload', (e) => {
      if (toDock) return;
      const ua = (w.navigator as any).userActivation;
      asked = !!ua?.hasBeenActive;
      if (asked) { e.preventDefault(); (e as any).returnValue = ''; }
    });
    const watch = setInterval(() => {
      if (!w.closed) return;
      clearInterval(watch);
      iw.term!.write = origWrite;
      try { iw.socket!.send('1:' + iw.term!.cols + ':' + iw.term!.rows + ':'); } catch { /* closed */ }
      onClosed(toDock ? true : asked ? false : null);
    }, 500);
  };
  boot();
  return 'shared';
}
