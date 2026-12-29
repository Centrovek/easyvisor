// The phone layout: on a small screen the side menu slides in, the main links
// move to the bottom, and consoles use the whole screen. The same layout shows
// in the app, in a phone's browser and in a very narrow window.
const QUERY = '(max-width: 760px), (pointer: coarse) and (max-height: 500px)'; // the second one is a phone on its side
const m = typeof matchMedia === 'function' ? matchMedia(QUERY) : null;

export const phone = $state({ on: !!m?.matches, /** the side menu is showing */ menu: false });
m?.addEventListener('change', () => { phone.on = m.matches; phone.menu = false; });

/** Marks the app's outermost element, which is what the styles go by. Returns how to stop. */
export const markPhone = (root: HTMLElement) => $effect.root(() => { $effect(() => { root.classList.toggle('phone', phone.on); }); });
