// How the rules of every firewall show: one choice, kept in this browser.
// The lanes are the default.
export type FwView = 'lanes' | 'detailed' | 'basic';
const KEY = 'ev_fw_view';
const read = (): FwView => { try { const v = localStorage.getItem(KEY); return v === 'detailed' || v === 'basic' ? v : 'lanes'; } catch { return 'lanes'; } };
export const fwView = $state<{ is: FwView }>({ is: read() });
export function showAs(v: FwView) {
  fwView.is = v;
  try { if (v === 'lanes') localStorage.removeItem(KEY); else localStorage.setItem(KEY, v); } catch { /* private windows may refuse */ }
}
