// The extension's content script. Chrome only runs it on servers the user
// connected (see src/lib/connect.ts), in the page itself and not in its frames
// (console.ts is for those). It runs in the page's own JavaScript context
// ("main world"): in the stock UI page it adds an Easyvisor button and opens
// Easyvisor over the page in a shadow root.
// It uses no extension APIs, which is what lets it run in the main world, where
// the dock can reach into the console frames (locked sizes, pop-out).
import { takeReturn } from '../lib/openid';

const isConsole = new URLSearchParams(location.search).has('console');

if (!isConsole && window.top === window) {
  takeReturn(true); // now, because the stock UI would use up an OpenID code meant for Easyvisor
  const start = async () => {
    const { mountApp } = await import('../app/mount');
    const host = document.createElement('div');
    host.id = 'easyvisor-host';
    // The page underneath can't scroll while the app is open, so the overlay scrolls itself.
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483000;display:none;overflow:auto';
    const shadow = host.attachShadow({ mode: 'open' });
    document.documentElement.append(host);

    let close: (() => void) | null = null;
    const open = () => {
      if (close) return;
      host.style.display = 'block';
      document.documentElement.style.overflow = 'hidden';
      close = mountApp(shadow, { onClose: hide });
      if (location.hash !== '#easyvisor') history.replaceState(null, '', '#easyvisor');
    };
    function hide() {
      close?.();
      close = null;
      host.style.display = 'none';
      document.documentElement.style.overflow = '';
      if (location.hash === '#easyvisor') history.replaceState(null, '', location.pathname + location.search);
    }

    const btn = document.createElement('button');
    btn.textContent = 'Easyvisor';
    btn.title = 'Open Easyvisor';
    btn.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147482999;font:600 12px system-ui,sans-serif;color:#fff;border:0;border-radius:999px;padding:7px 14px;cursor:pointer;background:linear-gradient(135deg,#4f9cf9,#8b5cf6);box-shadow:0 4px 14px #0006';
    btn.onclick = open;
    document.documentElement.append(btn);
    if (location.hash === '#easyvisor') open();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}
