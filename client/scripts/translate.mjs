// Easyvisor in other languages, without touching the pages.
//
// Pages are written in plain English. While building, this finds the text in
// every .svelte and .ts file and wraps it in t(), with the English as the key:
//
//   <p>{n} disk{n === 1 ? '' : 's'} left</p>
//   -> <p>{n === 1 ? t("{0} disk left", n) : t("{0} disks left", n)}</p>
//
// A choice between words inside a sentence becomes one whole sentence per
// choice, so each language can order and inflect it as it needs. t() (in
// src/lib/lang.ts) shows the English for anything a language file lacks.
//
//   node scripts/translate.mjs            how complete each language is
//   node scripts/translate.mjs --keys     every text, as JSON, with its files
//   node scripts/translate.mjs --missing de   texts without a translation, as JSON
//   node scripts/translate.mjs --prune    drop translations of texts that are gone
//
// See docs/LANGUAGES.md.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'svelte/compiler';
import MagicString from 'magic-string';

const ROOT = resolve(import.meta.dirname, '..');
const SRC = join(ROOT, 'src');
const LANG = join(SRC, 'lang');
const RUNTIME = join(SRC, 'lib/lang.ts');
/** Files whose text is never shown, or must stay as it is. */
const SKIP_FILES = /(\.test\.ts|\.fixtures\.ts|\.gen\.ts|\.d\.ts|\/lib\/lang(rules|pick)?\.ts|\/content\/watch\.ts)$/;
/** `notText` look like words but are commands, names or values; `words` are small words that a file shows, and `values` texts it only compares or sends, where the code alone doesn't tell; `data` are texts that come from elsewhere and are shown with said(). */
export const RULES = JSON.parse(readFileSync(join(LANG, 'rules.json'), 'utf8'));
const NOT_TEXT = new Set(RULES.notText);

// ---- what counts as text ---------------------------------------------------------------------------

const HOLE = /\{\d+\}/g;
const isWordy = (s) => /\p{L}{2}/u.test(s.replace(HOLE, ' '));
/** Commands, paths, CSS and the like. */
const isCode = (s) => /^\s*[/#.@$<-]/.test(s) || /\s--?[a-z]|\/api2\/|:\/\/|[{;]\s*[a-z-]+:|^[a-z-]+:\s?[\w#(-]+;?$|^(var|calc|url|rgba?|repeat|minmax|translate)\(/.test(s) || /^[\w-]+(=|:\{\d)/.test(s);
/** `shown`: it stands where only text for people goes, so one small word counts too. */
function isText(s, shown) {
  if (!isWordy(s) || isCode(s) || NOT_TEXT.has(s)) return false;
  const bare = s.replace(HOLE, '').trim();
  if (/\s/.test(s.replace(/^\s+|\s+$/g, ''))) return true;
  return shown ? (/^[\p{L}’'….,:?!()>-]+$/u.test(bare) && !/^[A-Z]+[\dA-Z]*$|\p{Ll}\p{Lu}|\p{L}[.:]\p{L}/u.test(bare) && (!/^\p{Ll}.*-/u.test(bare) || /^(read-only|third-party)$/.test(bare))) : /^\p{Lu}\p{Ll}[\p{L}’'-]*[….:?!]?$/u.test(bare);
}

// Object keys whose values are read by people.
const SHOWN_KEYS = new Set(['label', 'help', 'title', 'body', 't', 'ok', 'placeholder', 'unit', 'sub', 'intro', 'warn', 'text', 'val', 'hint', 'note', 'what', 'head', 'empty', 'desc', 'reason', 'tag', 'busy', 'cancel', 'v', 'get', 'chip', 'small', 'foot']);
const HIDDEN_KEYS = new Set(['run', 'style', 'class', 'k', 'path', 'href', 'type', 'kind', 'icon', 'color', 'level', 'cmd', 'command']);
const SHOWN_ATTRS = new Set(['title', 'placeholder', 'aria-label', 'alt', 'label', 'text', 'help', 'hint', 'note', 'empty', 'sub', 'what', 'unit', 'none', 'body', 'message', 'aria-description']);
const HIDDEN_ATTRS = new Set(['class', 'style', 'id', 'href', 'src', 'type', 'name', 'role', 'for', 'rel', 'target', 'accept', 'value', 'autocomplete', 'inputmode', 'd', 'viewBox', 'fill', 'stroke', 'kind', 'slot', 'pattern', 'transform']);
/** Methods that look for, cut up or store a string: their text isn't shown. */
const HIDDEN_CALLS = new Set(['includes', 'startsWith', 'endsWith', 'indexOf', 'split', 'match', 'test', 'has', 'get', 'set', 'delete', 'querySelector', 'querySelectorAll', 'getItem', 'setItem', 'removeItem', 'addEventListener', 'removeEventListener', 'getAttribute', 'setAttribute', 'createElement', 'write', 'opt', 'encodeURIComponent', 'enc', 'go', 'nav', 'need', 'replaceAll', 'RegExp', 'Set', 'URLSearchParams', 'closest', 'getPropertyValue']);
const NO_TEXT_IN = new Set(['code', 'pre', 'style', 'script', 'kbd']);

// ---- finding and wrapping --------------------------------------------------------------------------

class File {
  constructor(code, id) { this.code = code; this.id = id; this.edits = []; this.found = new Set(); this.values = new Set(); this.same = new Set(); this.words = new Set(RULES.words[relative(SRC, id)] ?? []); this.notShown = new Set(RULES.values[relative(SRC, id)] ?? []); }
  src(n) { return this.render(n.start, n.end); }
  /** The source between two places, with the edits inside it applied. */
  render(a, b) {
    let out = '', at = a;
    for (const e of this.edits.filter((e) => e.a >= a && e.b <= b).sort((x, y) => x.a - y.a || y.b - x.b)) {
      if (e.a < at) continue; // inside an edit that already covers it
      out += this.code.slice(at, e.a) + e.s; at = e.b;
    }
    return out + this.code.slice(at, b);
  }
  edit(a, b, s) { this.edits = this.edits.filter((e) => !(e.a >= a && e.b <= b)); this.edits.push({ a, b, s }); }

  // -- messages: text with holes ------------------------------------------------------------------
  // A message is a list of parts: a string, { e: source } for a value, or
  // { test, yes, no } for a choice between two messages.

  /** A string, template, choice or plural() as a message; null for any other value. */
  message(n) {
    n = bare(n);
    if (isStr(n)) return [n.value];
    if (n.type === 'TemplateLiteral') return n.quasis.flatMap((q, i) => [q.value.cooked ?? '', ...(n.expressions[i] ? this.hole(n.expressions[i]) : [])]);
    if (n.type === 'ConditionalExpression') return [this.choice(n)];
    if (joined(n)) return [n.left, n.right].flatMap((x) => this.hole(x));
    const p = this.plural(n);
    return p && [p];
  }
  hole(x) {
    const n = bare(x);
    if (n.type === 'TemplateLiteral' || isStr(n) || joined(n)) return this.message(n);
    if (n.type === 'ConditionalExpression' && [n.consequent, n.alternate].some((b) => literal(b) || joined(b))) { this.walk(n.test, false); return [this.choice(n)]; }
    const p = this.plural(n);
    if (p) return [p];
    this.walk(x, true);
    return [{ e: this.src(x) }];
  }
  choice(n) { return { test: this.code.slice(n.test.start, n.test.end), testSrc: this.src(n.test), yes: this.hole(n.consequent), no: this.hole(n.alternate) }; }
  /** plural(3, 'disk') and plural(3, 'entry', 'entries'), the helper several files have. */
  plural(n) {
    if (n.type !== 'CallExpression' || n.callee.name !== 'plural' || !isStr(n.arguments[1])) return null;
    const [c, one, many] = n.arguments;
    this.walk(c, false);
    const e = this.src(c);
    return { test: `(${e}) === 1`, testSrc: `(${e}) === 1`, yes: [{ e }, ` ${one.value}`], no: [{ e }, ` ${many ? many.value : one.value + 's'}`] };
  }

  /** The message as source that shows it in the chosen language, or null if there is no text in it. */
  emit(parts, shown) {
    parts = join2(parts);
    // " · " always stands between separate things, so each is its own text
    const segs = [[]];
    for (const p of parts) {
      if (typeof p !== 'string') { segs.at(-1).push(p); continue; }
      p.split(/( +· +)/).forEach((s, i) => { if (i % 2) segs.push([s], []); else if (s) segs.at(-1).push(s); });
    }
    let any = false;
    const out = segs.filter((s) => s.length).map((s) => {
      const r = this.segment(s, shown);
      if (r.any) any = true;
      return r.s;
    });
    return any ? (out.length > 1 ? `(${out.join(' + ')})` : out[0]) : null;
  }
  segment(parts, shown) {
    const alone = parts.length === 1;
    let any = false;
    // An added sentence, or something in brackets, is translated on its own
    const apart = (p) => [p.yes, p.no].every((b) => { b = join2(b); return !b.length || (typeof b[0] === 'string' && /^(\s*[·(]|[.,;:]?\s+[\p{Lu}“(])/u.test(b[0])) || (b.length === 1 && b[0].e); });
    const tests = [];
    const nested = (p) => {
      const side = (b) => { b = join2(b); if (!b.length) return "''"; const r = this.segmentOrRaw(b, true); if (r.any) any = true; return r.s; };
      return { e: `(${p.testSrc} ? ${side(p.yes)} : ${side(p.no)})` };
    };
    const settle = (list) => list.flatMap((p) => {
      if (typeof p === 'string' || p.e !== undefined) return [p];
      if (!alone && apart(p)) return [nested(p)];
      if (!tests.some((x) => x.test === p.test)) { if (tests.length === 5) return [nested(p)]; tests.push(p); }
      return [{ ...p, yes: settle(p.yes), no: settle(p.no) }];
    });
    parts = settle(parts);
    const build = (i, picks) => {
      if (i < tests.length) {
        // a test inside a side that wasn't picked changes nothing
        const yes = build(i + 1, { ...picks, [tests[i].test]: true }), no = build(i + 1, { ...picks, [tests[i].test]: false });
        return yes === no ? yes : `(${tests[i].testSrc} ? ${yes} : ${no})`;
      }
      const flat = (l) => l.flatMap((p) => (typeof p === 'string' || p.e !== undefined ? [p] : flat(picks[p.test] ? p.yes : p.no)));
      const r = this.leaf(join2(flat(parts)), shown || !alone || parts.some((p) => typeof p === 'string' && this.words.has(p.trim())));
      if (r.any) any = true;
      return r.s;
    };
    return { s: build(0, {}), get any() { return any; } };
  }
  segmentOrRaw(b, shown) { const s = this.emit(b, shown); return s ? { s, any: true } : { s: raw(b), any: false }; }
  leaf(parts, shown) {
    const args = [];
    const key = parts.map((p) => (typeof p === 'string' ? p : `{${args.push(p.e) - 1}}`)).join('');
    const [, a, mid, z] = key.match(/^(\s*)([\s\S]*?)(\s*)$/);
    const k = mid;
    if (!isText(k, shown || this.words.has(k)) || this.notShown.has(k)) return { s: raw(parts), any: false };
    this.found.add(k);
    const call = `__t(${[JSON.stringify(k), ...args].join(', ')})`;
    return { s: a || z ? `(${[a && JSON.stringify(a), call, z && JSON.stringify(z)].filter(Boolean).join(' + ')})` : call, any: true };
  }

  // -- walking the code ---------------------------------------------------------------------------

  walk(n, shown) {
    if (!n || typeof n !== 'object') return;
    if (isStr(bare(n)) && this.words.has(bare(n).value.trim())) { this.wrap(bare(n), true); return; }
    if ((shown === 'never' || shown === 'same') && literal(n)) {
      n = bare(n);
      if (!isStr(n)) return;
      this.values.add(n.value);
      // comparing with a text means the other side is one too, so both are translated
      if (shown === 'same' && isText(n.value, false) && !this.notShown.has(n.value)) { this.same.add(n.value); this.wrap(n, false); }
      return;
    }
    if (Array.isArray(n)) { for (const x of n) this.walk(x, shown); return; }
    switch (n.type) {
      case 'Literal': case 'TemplateLiteral': case 'CallExpression': {
        if (n.type === 'Literal' && typeof n.value !== 'string') return;
        const isPlural = n.type === 'CallExpression' && n.callee.name === 'plural' && isStr(n.arguments[1]);
        if (n.type === 'CallExpression' && !isPlural) return this.call(n, shown);
        return this.wrap(n, shown);
      }
      case 'ConditionalExpression':
        this.walk(n.test, false); this.walk(n.consequent, shown); this.walk(n.alternate, shown); return;
      case 'LogicalExpression':
        this.walk(n.left, n.operator === '&&' ? false : shown); this.walk(n.right, shown); return;
      case 'BinaryExpression':
        if (joined(n) && shown !== 'never') return this.wrap(n, shown);
        for (const x of [n.left, n.right]) this.walk(x, literal(x) ? (/^[!=]==?$/.test(n.operator) ? 'same' : 'never') : false);
        return;
      case 'Property': case 'PropertyDefinition': {
        if (n.computed) this.walk(n.key, false);
        const k = n.key.name ?? n.key.value;
        if (n.shorthand) return;
        if (HIDDEN_KEYS.has(k) && literal(n.value) && (k === 'k' || !this.words.has(bare(n.value).value))) return;
        // in a form `def` is the value a field starts with; next to `val` it is what the page shows
        if (k === 'def' && shown !== 'val') return this.walk(n.value, 'never');
        return this.walk(n.value, SHOWN_KEYS.has(k) || k === 'def' || shown === 'map');
      }
      case 'ArrayExpression':
        // a list of small words is a list of values, not of labels
        if (n.elements.length > 2 && n.elements.every((e) => isStr(e) && /^\p{Ll}\S*$/u.test(e.value))) return this.walk(n.elements, shown === 'same' ? shown : 'never');
        // [value, label] pairs, and lists of them
        if (n.elements.length >= 2 && n.elements.length <= 4 && n.elements[0] && literal(n.elements[0]) && !n.elements.some((e) => e?.type === 'SpreadElement')) {
          // ['Running', (g) => …] is a label with what belongs to it
          const label = /^\p{Lu}\p{Ll}/u.test(bare(n.elements[0]).value ?? '') && !literal(n.elements[1]);
          this.walk(n.elements[0], label ? true : /^\S*$/.test(bare(n.elements[0]).value ?? '') ? 'never' : shown);
          for (const e of n.elements.slice(1)) this.walk(e, shown === 'never' || shown === 'same' ? shown : true);
          return;
        }
        return this.walk(n.elements, shown === 'map' ? true : shown);
      case 'ObjectExpression': return this.walk(n.properties, n.properties.some((p) => (p.key?.name ?? p.key?.value) === 'val') ? 'val' : shown);
      case 'VariableDeclarator': return this.walk(n.init, n.id.type === 'Identifier' && /^[A-Z][A-Z_]+$/.test(n.id.name) ? 'map' : false);
      case 'ArrowFunctionExpression': case 'FunctionExpression': case 'FunctionDeclaration':
        for (const p of n.params) if (p.type === 'AssignmentPattern') this.walk(p.right, false);
        return this.walk(n.body, n.body.type === 'BlockStatement' ? false : shown);
      case 'MemberExpression': this.walk(n.object, n.object.type === 'ArrayExpression' && n.property.name !== 'join' && n.object.elements.every(isStr) ? (n.property.name === 'includes' ? 'same' : 'never') : shown); if (n.computed && !literal(n.property)) this.walk(n.property, false); return;
      case 'SwitchCase': this.walk(n.test, 'same'); return this.walk(n.consequent, false);
      case 'ReturnStatement': return this.walk(n.argument, false);
      case 'AssignmentExpression': return this.walk(n.right, false);
      case 'ImportDeclaration': case 'ExportAllDeclaration': case 'ImportExpression': case 'TaggedTemplateExpression': return;
    }
    if (n.type?.startsWith('TS') && !['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression'].includes(n.type)) return;
    if (n.type?.startsWith('TS') || n.type === 'SpreadElement' || n.type === 'ChainExpression' || n.type === 'ParenthesizedExpression' || n.type === 'AwaitExpression') return this.walk(n.expression ?? n.argument, shown);
    for (const [k, v] of Object.entries(n)) if (v && typeof v === 'object' && !['loc', 'typeAnnotation', 'returnType', 'typeParameters', 'typeArguments', 'leadingComments', 'trailingComments', 'id', 'name_loc', 'metadata'].includes(k)) this.walk(v, false);
  }
  call(n, shown) {
    const name = n.callee.property?.name ?? n.callee.name;
    if (/^toLocale(Date|Time)?String$/.test(name)) {
      const a = n.arguments[0];
      if (!a) this.edit(n.end - 1, n.end, '__locale)');
      else if (a.type === 'ArrayExpression' && !a.elements.length) this.edit(a.start, a.end, '__locale');
    }
    this.walk(n.callee, shown);
    for (const a of n.arguments) {
      if (HIDDEN_CALLS.has(name) && literal(a)) { this.walk(a, 'never'); continue; }
      this.walk(a, name === 'join' && isStr(a) && isWordy(a.value) ? true : n.callee.name?.startsWith('$') ? shown : false);
    }
  }
  wrap(n, shown) {
    const m = this.message(n);
    const s = m && this.emit(m, !!shown);
    if (s) this.edit(n.start, n.end, s);
  }

  // -- walking the page ---------------------------------------------------------------------------

  nodes(f) {
    if (!f) return;
    let run = [];
    const flush = () => { this.run(run); run = []; };
    for (const n of f.nodes) {
      if (inline(n)) { this.node(n); run.push(n); continue; }
      if (n.type === 'Text' || n.type === 'ExpressionTag') { run.push(n); continue; }
      if (n.type === 'Comment') { flush(); continue; }
      flush();
      this.node(n);
    }
    flush();
  }
  /** Text and values next to each other make one message. */
  run(l) {
    while (l.length && l[0].type === 'Text' && !l[0].data.trim()) l.shift();
    while (l.length && l.at(-1).type === 'Text' && !l.at(-1).data.trim()) l.pop();
    if (!l.length) return;
    // <b>, <a> and the like stay where their sentence wants them, when they stand inside one
    const words = (n) => n && ((n.type === 'Text' && /\p{L}/u.test(n.data)) || n.type === 'ExpressionTag');
    const joins = l.map((n, i) => inline(n) && (words(l[i - 1]) || words(l[i + 1])) && (!/^(span|small)$/.test(n.name) || (words(l[i - 1]) && words(l[i + 1])))
      && !(l[i - 1]?.type === 'Text' && !/[\s(“"'·/]$/.test(l[i - 1].data)) && !(l[i + 1]?.type === 'Text' && !/^[\s).,;:?!”"'’]/.test(l[i + 1].data)));
    const cut = l.findIndex((n, i) => inline(n) && !joins[i]);
    if (cut >= 0) { this.run(l.slice(0, cut)); this.run(l.slice(cut + 1)); return; }
    const els = l.filter(inline);
    if (els.length) {
      if (!l.some((n) => n.type === 'Text' && isWordy(n.data)) || els.length > 6) { for (const [a, b] of between(l)) this.run(l.slice(a, b)); return; }
      const parts = l.flatMap((n) => (inline(n) ? [{ e: JSON.stringify(String.fromCharCode(0xe000 + els.indexOf(n))) }] : n.type === 'Text' ? [n.data.replace(/\s+/g, ' ')] : this.hole(n.expression)));
      const s = this.emit(parts, true);
      if (!s) return;
      const id = l[0].start;
      const snip = els.map((e, i) => `{#snippet __e${id}_${i}()}${this.src(e)}{/snippet}`).join('');
      const pick = els.map((e, i) => `${i ? '{:else if' : '{#if'} __p === ${i}}{@render __e${id}_${i}()}`).join('');
      this.edit(l[0].start, l.at(-1).end, `${snip}{#each __parts(${s}) as __p}${pick}{:else}{__p}{/if}{/each}`);
      return;
    }
    if (l.length === 1 && l[0].type === 'ExpressionTag') return this.walk(l[0].expression, true);
    const parts = l.flatMap((n) => (n.type === 'Text' ? [n.data.replace(/\s+/g, ' ')] : this.hole(n.expression)));
    const s = this.emit(parts, true);
    if (s) this.edit(l[0].start, l.at(-1).end, `{${s}}`);
  }
  node(n) {
    if (n.type === 'RegularElement' && NO_TEXT_IN.has(n.name)) return this.attrs(n);
    if (n.attributes) this.attrs(n);
    for (const k of ['expression', 'test']) if (n[k] && n.type !== 'SnippetBlock') this.walk(n[k], false);
    if (n.type === 'ConstTag') this.walk(n.declaration, false);
    if (n.key) this.walk(n.key, false);
    for (const k of ['fragment', 'body', 'consequent', 'alternate', 'fallback', 'pending', 'then', 'catch']) if (n[k]?.nodes) this.nodes(n[k]);
  }
  attrs(n) {
    for (const a of n.attributes) {
      if (a.type === 'SpreadAttribute') { this.walk(a.expression, false); continue; }
      if (a.type !== 'Attribute' || a.value === true) { if (a.expression) this.walk(a.expression, false); continue; }
      const name = a.name, value = Array.isArray(a.value) ? a.value : [a.value];
      if (name.startsWith('on')) { this.walk(value[0].expression, false); continue; }
      if (HIDDEN_ATTRS.has(name)) continue;
      const shown = SHOWN_ATTRS.has(name);
      if (value.length === 1 && value[0].type === 'ExpressionTag') { this.walk(value[0].expression, shown); continue; }
      const s = this.emit(value.flatMap((v) => (v.type === 'Text' ? [v.data] : this.hole(v.expression))), shown);
      if (s) this.edit(value[0].start - (this.code[value[0].start - 1] === '"' ? 1 : 0), value.at(-1).end + (this.code[value.at(-1).end] === '"' ? 1 : 0), `{${s}}`);
    }
  }
}

const bare = (n) => { while (n && ['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'ParenthesizedExpression'].includes(n.type)) n = n.expression; return n; };
/** An element that can be part of a sentence. */
const inline = (n) => (n.type === 'RegularElement' && /^(b|strong|a|code|i|em|button|span|small)$/.test(n.name) && n.fragment.nodes.length > 0 && !n.attributes.some((a) => a.type === 'BindDirective' || (a.name === 'class' && a.value?.[0]?.data?.match(/chip|tag|btn|dot|pill/)))) || (n.type === 'Component' && n.name === 'Obj');
/** The stretches of a run between its elements. */
const between = (l) => { const at = [-1, ...l.flatMap((n, i) => (inline(n) ? [i] : [])), l.length]; return at.slice(1).map((b, i) => [at[i] + 1, b]).filter(([a, b]) => b > a); };
const isStr = (n) => n?.type === 'Literal' && typeof n.value === 'string';
const literal = (n) => { n = bare(n); return isStr(n) || n?.type === 'TemplateLiteral'; };
/** 'up ' + time: strings put together with +, which make one message. */
const joined = (n) => { n = bare(n); return n?.type === 'BinaryExpression' && n.operator === '+' && [n.left, n.right].some((x) => literal(x) || joined(x)); };
const join2 = (l) => l.reduce((o, p) => { if (p === '') return o; if (typeof p === 'string' && typeof o.at(-1) === 'string') o[o.length - 1] += p; else o.push(p); return o; }, []);
const quote = (s) => '`' + s.replace(/[`\\]|\$\{/g, '\\$&') + '`';
/** The message as it was, for parts without text. */
const raw = (l) => (l.length === 1 && l[0].e !== undefined ? `(${l[0].e})` : l.every((p) => typeof p === 'string') ? JSON.stringify(l.join('')) : '`' + l.map((p) => (typeof p === 'string' ? quote(p).slice(1, -1) : p.e !== undefined ? `\${${p.e}}` : `\${${p.testSrc} ? ${raw(join2(p.yes))} : ${raw(join2(p.no))}}`)).join('') + '`');

export function read(code, id) {
  const f = new File(code, id);
  let at;
  if (id.endsWith('.svelte')) {
    const ast = parse(code, { modern: true });
    for (const s of [ast.module, ast.instance]) if (s) f.walk(s.content.body, false);
    f.nodes(ast.fragment);
    at = (ast.module ?? ast.instance)?.content.start;
  } else {
    // the same parser reads plain TypeScript too, as a page with only a script
    const open = '<script lang="ts">';
    f.code = open + code + '\n</script>';
    f.walk(parse(f.code, { modern: true }).instance.content.body, false);
    f.shift = open.length;
    at = open.length;
  }
  return { f, at };
}

/** The file with its text wrapped, or null when it has none. */
export function translate(code, id) {
  const { f, at } = read(code, id);
  if (!f.edits.length) return null;
  const s = new MagicString(code), by = f.shift ?? 0;
  for (const e of f.edits) s.overwrite(e.a - by, e.b - by, e.s);
  const imp = `import { t as __t, parts as __parts, locale as __locale } from ${JSON.stringify(RUNTIME)};`;
  if (at === undefined) s.prepend(`<script>${imp}</script>\n`);
  else s.appendRight(at - by, imp);
  return { code: s.toString(), map: s.generateMap({ hires: true, source: id }) };
}
/** Every text in a file. */
export const texts = (code, id) => [...read(code, id).f.found];

/**
 * The Vite plugin. A page loads only the language it shows. The extension's
 * content script has to be one file, so it carries them all (`bundled`).
 */
export function translations({ bundled = false } = {}) {
  const WORDS = 'virtual:easyvisor-words', PICK = JSON.stringify(join(SRC, 'lib/langpick.ts'));
  const file = (l) => JSON.stringify(join(LANG, `${l}.json`));
  return {
    name: 'easyvisor-translations',
    enforce: 'pre',
    resolveId: (id) => (id === WORDS ? '\0' + WORDS : undefined),
    load(id) {
      if (id !== '\0' + WORDS) return;
      return bundled
        // as strings, so a page only pays for reading the language it shows
        ? `import { language } from ${PICK};\nconst files = { ${languages().map((l) => `${l}: ${JSON.stringify(JSON.stringify(readLang(l)))}`).join(', ')} };\nexport const words = language in files ? JSON.parse(files[language]) : {};`
        : `import { language } from ${PICK};\nconst files = { ${languages().map((l) => `${l}: () => import(${file(l)})`).join(', ')} };\nexport const words = (await files[language]?.())?.default ?? {};`;
    },
    transform(code, id) {
      if (!id.startsWith(SRC) || !/\.(svelte|ts)$/.test(id) || SKIP_FILES.test(id)) return null;
      return translate(code, id);
    },
  };
}

// ---- the language files --------------------------------------------------------------------------------

function files(dir) { return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)])); }
/** Every text in Easyvisor, with the files it is in. */
export function allTexts() {
  const out = new Map(RULES.data.map((k) => [k, ['lang/rules.json']]));
  for (const f of files(SRC).sort()) {
    if (!/\.(svelte|ts)$/.test(f) || SKIP_FILES.test(f)) continue;
    for (const k of texts(readFileSync(f, 'utf8'), f)) out.set(k, [...(out.get(k) ?? []), relative(SRC, f)]);
  }
  return out;
}
export const languages = () => readdirSync(LANG).filter((f) => f.endsWith('.json') && f !== 'rules.json').map((f) => f.slice(0, -5)).sort();
export const readLang = (l) => JSON.parse(readFileSync(join(LANG, `${l}.json`), 'utf8'));
const readOrNew = (l) => (languages().includes(l) ? readLang(l) : {});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, lang] = process.argv.slice(2), all = allTexts();
  if (cmd === '--keys') console.log(JSON.stringify(Object.fromEntries(all), null, 1));
  else if (cmd === '--missing') { const have = readOrNew(lang); console.log(JSON.stringify(Object.fromEntries([...all.keys()].filter((k) => !have[k]).map((k) => [k, ''])), null, 1)); }
  else if (cmd === '--prune') for (const l of languages()) { const have = readLang(l); writeFileSync(join(LANG, `${l}.json`), JSON.stringify(Object.fromEntries([...all.keys()].filter((k) => k in have).map((k) => [k, have[k]])), null, 1) + '\n'); }
  else for (const l of languages()) { const have = readLang(l), n = [...all.keys()].filter((k) => have[k]).length; console.log(`${l}: ${n} of ${all.size} texts (${Math.floor((n / all.size) * 100)}%)`); }
}
