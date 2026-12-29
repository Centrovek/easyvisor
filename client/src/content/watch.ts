import { ENDED } from '../lib/terminal';

// The console watcher, for the stock console pages (/?console=...) inside
// Easyvisor's iframes. Same as the proxy's spike/proxy/static/console.js: it
// reports when the console's websocket closes. termproxy only notices an
// exited shell when it next writes a keystroke to it, so when the output ends
// in "logout" the watcher sends a NUL (Ctrl+@), which ends a finished
// session at once and does nothing visible in a live shell. A shell on another
// node is an ssh connection, which says goodbye with a line of its own and can
// take a moment to go, so the watcher tries a few times.
/** xterm.js 6 fades its scrollbar in while scrolling and out after. Keep it
 *  shown at all times instead (a locked console hides it altogether). */
export const SCROLLBAR_CSS = '.xterm .xterm-scrollable-element>.scrollbar.vertical.invisible{opacity:1!important;pointer-events:auto!important}.xterm .xterm-scrollable-element>.scrollbar.vertical{background:#ffffff0a}';
export function showScrollbar(d: Document = document) {
  const st = d.createElement('style');
  st.id = 'ev-scrollbar';
  st.textContent = SCROLLBAR_CSS;
  const to = d.head ?? d.documentElement;
  if (to) to.appendChild(st);
  else d.addEventListener('DOMContentLoaded', () => d.head.appendChild(st), { once: true }); // too early: nothing of the page is there yet
}

export function watchConsoleSocket() {
  if (window.parent === window) return;
  const Native = window.WebSocket;
  const Watched = function (this: unknown, url: string | URL, protocols?: string | string[]) {
    const ws = protocols === undefined ? new Native(url) : new Native(url, protocols);
    let opened = 0;
    let tail = '';
    let nudge: ReturnType<typeof setTimeout> | undefined;
    const poke = (left: number) => { if (ws.readyState !== 1) return; ws.send('0:1:\x00'); if (left) nudge = setTimeout(() => poke(left - 1), 1500); };
    const dec = new TextDecoder();
    ws.addEventListener('message', (e) => {
      if (!(e.data instanceof ArrayBuffer)) return;
      tail = (tail + dec.decode(e.data, { stream: true })).slice(-200);
      clearTimeout(nudge);
      if (ENDED.test(tail)) nudge = setTimeout(() => poke(2), 400);
    });
    ws.addEventListener('open', () => { opened = Date.now(); });
    ws.addEventListener('close', (e) => {
      try { window.parent.postMessage({ type: 'easyvisor-console-closed', code: e.code, clean: e.wasClean, opened, href: location.href }, location.origin); } catch { /* parent gone */ }
    });
    return ws;
  } as unknown as typeof WebSocket;
  (Watched as any).prototype = Native.prototype;
  for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'] as const) (Watched as any)[k] = Native[k];
  window.WebSocket = Watched;
}
