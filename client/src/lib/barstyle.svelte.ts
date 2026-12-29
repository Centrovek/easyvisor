// Where a usage bar's number goes: inside the bar, or beside it. Picked on the
// Appearance page and kept in this browser.
const KEY = 'ev_bars';
const read = () => { try { return localStorage.getItem(KEY) !== 'beside'; } catch { return true; } };
export const barStyle = $state({ inside: read() });
export function setBars(inside: boolean) {
  barStyle.inside = inside;
  try { localStorage.setItem(KEY, inside ? 'inside' : 'beside'); } catch { /* private windows may refuse */ }
}
