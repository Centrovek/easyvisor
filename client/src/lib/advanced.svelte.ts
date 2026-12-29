// "Show advanced details" in the user menu: the fields and columns marked
// `adv` are hidden until it is on. Kept in this browser.
const KEY = 'ev_advanced';
const read = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
export const advanced = $state({ on: read() });
export function toggleAdvanced() {
  advanced.on = !advanced.on;
  try { localStorage.setItem(KEY, advanced.on ? '1' : '0'); } catch { /* private windows may refuse */ }
}
/** Marks the app's outermost element, which is what the styles go by. Returns how to stop. */
export const markAdvanced = (root: HTMLElement) => $effect.root(() => { $effect(() => { root.classList.toggle('showadv', advanced.on); }); });
