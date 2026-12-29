// Reads the tokens block in docs/DESIGN-STANDARDS.md and writes
//   src/app/tokens.gen.css  — CSS variables for the app, the dock and the popup
//   src/lib/tokens.gen.ts   — the same values for code (numbers stay numbers)
// Run by the Vite plugin below on every build and on every change to the doc
// while watching; also `node scripts/tokens.mjs` by hand.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const here = import.meta.dirname;
export const DOC = resolve(here, '../../docs/DESIGN-STANDARDS.md');
const CSS = resolve(here, '../src/app/tokens.gen.css');
const TS = resolve(here, '../src/lib/tokens.gen.ts');

export function parse(md) {
  const m = md.match(/```tokens\n([\s\S]*?)```/);
  if (!m) throw new Error('DESIGN-STANDARDS.md has no ```tokens block');
  const out = [];
  for (const raw of m[1].split('\n')) {
    const line = raw.replace(/\s+#\s.*$/, '').trim(); // a note is " # ..."
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf(':');
    if (i < 1) throw new Error(`Token line has no "name: value": ${raw}`);
    const name = line.slice(0, i).trim(), value = line.slice(i + 1).trim();
    if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error(`Bad token name "${name}" (use lower-case-with-dashes)`);
    if (!value) throw new Error(`Token "${name}" has no value`);
    if (out.some((t) => t.name === name)) throw new Error(`Token "${name}" is listed twice`);
    out.push({ name, value });
  }
  return out;
}

const camel = (s) => s.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
const HEAD = '/* Generated from docs/DESIGN-STANDARDS.md by scripts/tokens.mjs. Do not edit: change the doc. */\n';

function writeIfChanged(file, text) {
  if (existsSync(file) && readFileSync(file, 'utf8') === text) return false;
  writeFileSync(file, text);
  return true;
}

export function generate() {
  const tokens = parse(readFileSync(DOC, 'utf8'));
  const css_ = tokens.filter((t) => !/^-?\d+(\.\d+)?(px)?$/.test(t.value) || !/-(rows|min|page|h|w)$/.test(t.name));
  const css = HEAD + ':host,:root,.ev-root{' + tokens.map((t) => `--${t.name}:${t.value}`).join(';') + '}\n';
  const ts = HEAD + 'export const T = {\n' + tokens.map((t) => {
    const n = /^-?\d+(\.\d+)?$/.test(t.value) ? t.value : /^-?\d+(\.\d+)?px$/.test(t.value) ? t.value.slice(0, -2) : JSON.stringify(t.value);
    return `  ${camel(t.name)}: ${n},`;
  }).join('\n') + '\n} as const;\n' +
    '\n/** Token names (as in the doc) whose values are CSS, not numbers: the ones a theme may change. */\n' +
    'export const CSS_TOKENS = ' + JSON.stringify(css_.map((t) => t.name)) + ' as const;\n' +
    '\n/** Those tokens\' standard values, exactly as written in the doc. */\n' +
    'export const STANDARD: Record<string, string> = ' + JSON.stringify(Object.fromEntries(css_.map((t) => [t.name, t.value]))) + ';\n';
  const a = writeIfChanged(CSS, css), b = writeIfChanged(TS, ts);
  return { count: tokens.length, changed: a || b };
}

/** Vite plugin: regenerate at the start of each build and rebuild when the doc changes. */
export function designTokens() {
  return {
    name: 'easyvisor-design-tokens',
    buildStart() {
      this.addWatchFile(DOC);
      generate();
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(here, 'tokens.mjs')) {
  const r = generate();
  console.log(`${r.count} tokens${r.changed ? ', files updated' : ', no change'}`);
}
