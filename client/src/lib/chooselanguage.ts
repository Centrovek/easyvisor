// The Language box in the user menu.
import { openForm, type Opt } from './form.svelte';
import { dock } from './consoles.svelte';
import { LANGS, nameOf } from './clusteroptionforms';
import { LANGUAGES, ownLanguage, setLanguage } from './langpick';

/** The languages, in their own words, and "default". One that only the standard page has stays in the list. */
export function languageOptions(): Opt[] {
  const own = ownLanguage();
  return [['', 'Default (the cluster\'s, or else the browser\'s)'], ...Object.entries(LANGUAGES), ...(own && !(own in LANGUAGES) ? [[own, `${nameOf(LANGS, own)} (Easyvisor shows English)`] as Opt] : [])];
}
export function chooseLanguage() {
  const n = dock.open.length;
  openForm({
    title: 'Language', ok: 'Use it',
    intro: 'For you, in this browser. The standard Proxmox page uses the same choice.',
    warn: n ? `The page loads again. ${n === 1 ? 'The open console closes' : `The ${n} open consoles close`}.` : undefined,
    fields: [{ k: 'lang', label: 'Language', type: 'select', wide: true, def: ownLanguage(), options: languageOptions(), help: 'Messages from Proxmox itself stay in English.' }],
    submit: async (v) => { setLanguage(v.lang); },
  });
}
