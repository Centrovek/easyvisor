// The rules behind the language setting and t(). No browser calls, so they can
// be tested; lang.ts applies them.

/**
 * Which language to show, as Proxmox decides it: the person's own choice, then
 * the cluster's, then the browser's. A choice Easyvisor has no file for gives
 * English rather than the next in line, because the person asked for something else.
 */
export function pickLanguage(own: string, cluster: string, browser: readonly string[], have: readonly string[]): string {
  const chosen = own || cluster;
  if (chosen) return match(chosen, have) ?? 'en';
  for (const b of browser) { const l = match(b, have); if (l) return l; }
  return 'en';
}
const base = (l: string) => l.toLowerCase().split(/[-_]/)[0];
const match = (l: string, have: readonly string[]) => (base(l) === 'en' ? 'en' : have.find((h) => h.toLowerCase() === l.toLowerCase().replace('-', '_')) ?? have.find((h) => h === base(l)));

/** For dates: the browser's own way of writing them, unless the page is in another language than the browser. */
export function dateLocale(language: string, browser: readonly string[]): string[] {
  return language === 'en' ? [] : [...browser.filter((b) => base(b) === base(language)), language.replace('_', '-')];
}

export function readCookie(all: string, name: string): string {
  const c = all.split(/;\s*/).find((x) => x.startsWith(name + '='));
  try { return c ? decodeURIComponent(c.slice(name.length + 1)) : ''; } catch { return ''; }
}

/** Put the values into a text: "{0} of {1}". */
export const fill = (text: string, args: unknown[]) => (args.length ? text.replace(/\{(\d+)\}/g, (m, i) => (+i < args.length ? String(args[+i] ?? '') : m)) : text);

/** The same, in pieces: the text's own words, and the values as { value }. */
export const pieces = (text: string, args: unknown[]): (string | { value: string })[] => text.split(/(\{\d+\})/).filter(Boolean).map((x) => { const i = /^\{(\d+)\}$/.exec(x)?.[1]; return i && +i < args.length ? { value: String(args[+i] ?? '') } : x; });

/** A text with elements in it, cut at them: strings, and the number of each element (the build marks them with these characters). */
export const cut = (text: string): (string | number)[] => text.split(/([\ue000-\ue00f])/).filter(Boolean).map((x) => (/^[\ue000-\ue00f]$/.test(x) ? x.charCodeAt(0) - 0xe000 : x));
