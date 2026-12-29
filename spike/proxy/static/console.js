// Injected by the Easyvisor proxy into the stock console pages (/?console=...),
// ahead of Proxmox's own scripts. It watches the console's websocket and tells
// the Easyvisor page that holds this console when the session ends, so the
// dock can close the tab (for example after typing "exit" in a shell).
//
// termproxy only notices that the shell has exited when it next tries to
// write a keystroke to it (pings, resizes and empty input don't count), so a
// tab could stay open until the user typed again. When the output ends in
// "logout", send a NUL (Ctrl+@): with the shell gone that ends the session
// at once; in a shell that's somehow still there, a NUL does nothing visible.
// A shell on another node is an ssh connection, which says goodbye with a line
// of its own and can take a moment to go, so this tries a few times.
// The browser extension's content script does the same (client/src/content).
(function () {
  // xterm.js 6 fades its scrollbar in and out; keep it shown at all times
  // (a locked console hides it altogether).
  var st = document.createElement('style');
  st.textContent = '.xterm .xterm-scrollable-element>.scrollbar.vertical.invisible{opacity:1!important;pointer-events:auto!important}.xterm .xterm-scrollable-element>.scrollbar.vertical{background:#ffffff0a}';
  (document.head || document.documentElement).appendChild(st);
  if (window.parent === window) return;
  var Native = window.WebSocket;
  function Watched(url, protocols) {
    var ws = protocols === undefined ? new Native(url) : new Native(url, protocols);
    var opened = 0, tail = '', nudge = 0, dec = new TextDecoder();
    function poke(left) {
      if (ws.readyState !== 1) return;
      ws.send('0:1:\x00');
      if (left) nudge = setTimeout(function () { poke(left - 1); }, 1500);
    }
    ws.addEventListener('message', function (e) {
      if (!(e.data instanceof ArrayBuffer)) return;
      tail = (tail + dec.decode(e.data, { stream: true })).slice(-200);
      clearTimeout(nudge);
      if (/logout\s*(Connection to \S+ closed\.\s*)?$/.test(tail)) nudge = setTimeout(function () { poke(2); }, 400);
    });
    ws.addEventListener('open', function () { opened = Date.now(); });
    ws.addEventListener('close', function (e) {
      try {
        window.parent.postMessage({ type: 'easyvisor-console-closed', code: e.code, clean: e.wasClean, opened: opened, href: location.href }, location.origin);
      } catch (err) { /* parent gone */ }
    });
    return ws;
  }
  Watched.prototype = Native.prototype;
  ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach(function (k) { Watched[k] = Native[k]; });
  window.WebSocket = Watched;
})();
