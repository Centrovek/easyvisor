// What the build puts around every text on the pages (scripts/translate.mjs):
// t() finds the text in the language file, with the English as the key. A text
// the file lacks stays English. See docs/LANGUAGES.md.
import { words } from 'virtual:easyvisor-words';
import { cut, fill, pieces } from './langrules';

export { locale } from './langpick';
export const t = (text: string, ...args: unknown[]): string => {
  const to = words[text] || text, out = fill(to, args);
  if (args.some((a) => typeof a === 'string' && /\D/.test(a))) { made.delete(out); made.set(out, [to, args]); if (made.size > 3000) made.delete(made.keys().next().value!); }
  return out;
};
// What the newest texts were made of, so that app/Named.svelte can tell the name
// of a node or guest in a sentence from the sentence's own words.
const made = new Map<string, [string, unknown[]]>();
export const madeOf = (text: string) => { const m = made.get(text); return m ? pieces(m[0], m[1]) : cuts.get(text) ?? null; };
type Pieces = ReturnType<typeof pieces>;
const cuts = new Map<string, Pieces>();
/** Say what a text was made of that no t() put together (lib/naming.ts, tagged). */
export const cutAs = (text: string, l: Pieces) => { cuts.delete(text); cuts.set(text, l); if (cuts.size > 1000) cuts.delete(cuts.keys().next().value!); };
export const parts = cut;
/** A word that comes from Proxmox or a file, such as a state, in the chosen language when `data` in src/lang/rules.json lists it. */
export const said = <T extends string | undefined>(text: T): T => ((text && words[text]) || text) as T;
