// Lists colours written straight into the client's code rather than taken from
// a design token (docs/DESIGN-STANDARDS.md): each hit should become var(--token).
// Then lists pages that build their own tables or cards instead of using tiles (src/app/tiles).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, relative, join } from 'node:path';

const root = resolve(import.meta.dirname, '../src');
const skip = /tokens\.gen\.|\.test\./;
const hits = [];
/** Fixed text colours on the theme's accent or red: unreadable in some themes. Use --on-acc and --on-fill. */
export const fixedText = [];
const walk = (d) => readdirSync(d).forEach((f) => {
  const p = join(d, f);
  if (statSync(p).isDirectory()) return walk(p);
  if (!/\.(svelte|css|ts)$/.test(f) || skip.test(f)) return;
  readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
    if (p.startsWith(join(root, 'app'))) /* the extension's popup has no themes */ for (const [rule] of line.matchAll(/\{[^{}]*background: ?var\(--(?:acc|bad)\)[^{}]*\}/g)) if (/[^-]color: ?(#|white)/.test(rule)) fixedText.push(`${relative(resolve(root, '..'), p)}:${i + 1}`);
    for (const m of line.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
      if (/&#|href=|#\//.test(line.slice(Math.max(0, m.index - 6), m.index + 2))) continue;
      hits.push(`${relative(resolve(root, '..'), p)}:${i + 1}  ${m[0]}`);
    }
  });
});
walk(root);
console.log(hits.length ? hits.join('\n') + `\n\n${hits.length} colours not from a token` : 'Every colour comes from a token.');

/** Pages not made of tiles yet. */
const later = ['dc/DcScripts.svelte', 'dc/DcUpdates.svelte'];
const pages = resolve(root, 'app/pages');
export const ownMarkup = readdirSync(pages, { recursive: true }).map(String).filter((f) => f.endsWith('.svelte') && !later.includes(f)).flatMap((f) =>
  readFileSync(join(pages, f), 'utf8').split('\n').flatMap((line, i) => (/<table|<section class="view|class="card[ "]/.test(line) ? [`src/app/pages/${f}:${i + 1}`] : [])));
if (fixedText.length) console.log(`\nText on accent or red that ignores the theme:\n${fixedText.join('\n')}`);
console.log(ownMarkup.length ? `\nTables or cards outside tiles:\n${ownMarkup.join('\n')}` : 'Every page is made of tiles.');
