// Easyvisor's own icon in the header and the browser tab: only the E, or the P
// turning into it. Picked on the Appearance page and kept in this browser.
// First looks (sign-in, the risk notice, README) always show the second one.
import plain from '../app/icons/plain.svg';
import firstLook from '../app/icons/first-look.webp';
const KEY = 'ev_icon';
export type IconName = 'plain' | 'first';
export const ICONS: Record<IconName, string> = { plain, first: firstLook };
const read = (): IconName => { try { return localStorage.getItem(KEY) === 'first' ? 'first' : 'plain'; } catch { return 'plain'; } };
export const appIcon = $state({ name: read() });
/** The tab's icon, in Easyvisor's own page. The extension leaves the one of Proxmox's page alone. */
const tabLink = () => document.querySelector<HTMLLinkElement>('link#ev-icon');
export const hasTabIcon = () => !!tabLink();
export function showTabIcon() { const l = tabLink(); if (l) { l.type = appIcon.name === 'first' ? 'image/webp' : 'image/svg+xml'; l.href = ICONS[appIcon.name]; } }
export function setIcon(name: IconName) {
  appIcon.name = name;
  showTabIcon();
  try { localStorage.setItem(KEY, name); } catch { /* private windows may refuse */ }
}
