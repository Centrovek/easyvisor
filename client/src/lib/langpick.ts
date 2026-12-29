// The language Easyvisor is in, settled before any page loads. The choice is
// Proxmox's own cookie, so the standard page and Easyvisor always match.
import { pickLanguage, readCookie, dateLocale } from './langrules';

/** Languages with a file in src/lang, by the code Proxmox uses, in their own words. */
export const LANGUAGES: Record<string, string> = { en: 'English', de: 'Deutsch', es: 'Español', fr: 'Français' };
const COOKIE = 'PVELangCookie', CLUSTER = 'ev_cluster_lang';
const page = typeof document !== 'undefined';
const browser = page ? navigator.languages ?? [] : [];
const stored = () => { try { return localStorage.getItem(CLUSTER) ?? ''; } catch { return ''; } };
const pick = () => (page ? pickLanguage(ownLanguage(), stored(), browser, Object.keys(LANGUAGES)) : 'en');

/** What the person chose, '' for nothing. */
export const ownLanguage = () => (page ? readCookie(document.cookie, COOKIE) : '');
export const language = pick();
export const locale = dateLocale(language, browser);

/** Texts are read when their file loads, so another language needs the page again. */
export function setLanguage(l: string) {
  const age = l ? 10 * 365 * 86400 : 0;
  document.cookie = `${COOKIE}=${encodeURIComponent(l)}; path=/; max-age=${age}; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`;
  location.reload();
}
/** Keep the cluster's language for the next visit. Tells whether the page should now be in another one. */
export function clusterLanguage(l: string): boolean {
  try { if (l) localStorage.setItem(CLUSTER, l); else localStorage.removeItem(CLUSTER); } catch { return false; }
  return stored() === l && pick() !== language;
}
