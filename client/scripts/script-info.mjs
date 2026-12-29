// What the community scripts are about: names, categories, icons, web ports and
// one line each, for src/lib/scriptinfo.gen.ts.
//
// The project moved this out of its repository in March 2026, to a database that
// is no longer open to read. So this takes the last public copy, which came under
// the repository's MIT licence. Scripts added since then have no entry.
//
//   git clone https://github.com/community-scripts/ProxmoxVE
//   node scripts/script-info.mjs <the clone>
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const COMMIT = 'bfedeb027785b805099b57dc1df0b3670cfc984b';
const repo = resolve(process.argv[2] ?? '.');
const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', maxBuffer: 1 << 28 });
const names = git('ls-tree', '--name-only', COMMIT, 'json/').trim().split('\n').filter((f) => /^json\/[a-z0-9._-]+\.json$/i.test(f));
const read = (f) => JSON.parse(git('show', `${COMMIT}:${f}`));

const cats = read('json/metadata.json').categories.sort((a, b) => a.sort_order - b.sort_order).map((c) => [c.id, c.name]);
/** The first sentence, or as much of it as fits. */
const line = (t) => {
  const s = String(t ?? '').replace(/\s+/g, ' ').trim();
  const one = s.match(/^.{20,}?[.!?](?= [A-Z]|$)/)?.[0] ?? s;
  return one.length <= 140 ? one : one.slice(0, 138).replace(/\s+\S*$/, '') + '…';
};
const ICON = /^https:\/\/cdn\.jsdelivr\.net\/gh\/selfhst\/icons(?:@main)?\/(webp|png)\/([a-z0-9._-]+)\.\1$/i;
const rows = names.map(read).filter((d) => d.slug && d.name).sort((a, b) => a.slug.localeCompare(b.slug)).map((d) => {
  const icon = String(d.logo ?? '').match(ICON);
  return [d.slug, d.name, d.categories ?? [], icon ? (icon[1] === 'webp' ? icon[2] : `${icon[2]}.png`) : '', d.interface_port ?? 0, line(d.description)];
});
writeFileSync(resolve(import.meta.dirname, '../src/lib/scriptinfo.gen.ts'), `// Made by scripts/script-info.mjs; don't edit.
// From https://github.com/community-scripts/ProxmoxVE at ${COMMIT.slice(0, 7)}.
// MIT License, Copyright (c) 2021-2026 tteck | community-scripts ORG
export const INFO_COMMIT = '${COMMIT}';
export const CATEGORIES: [number, string][] = ${JSON.stringify(cats)};
/** [slug, name, categories, icon, web port, one line] */
export const INFO: [string, string, number[], string, number, string][] = [
${rows.map((r) => '  ' + JSON.stringify(r)).join(',\n')},
];
`);
console.log(`${rows.length} scripts, ${cats.length} categories`);
