import { describe, expect, it } from 'vitest';
import { cut, dateLocale, fill, pickLanguage, readCookie } from './langrules';
import { LANGUAGES } from './langpick';
// @ts-ignore plain JS build script
import { allTexts, languages, readLang, RULES, translate } from '../../scripts/translate.mjs';

describe('which language', () => {
  const have = ['en', 'de', 'es', 'fr'];
  it("takes the person's choice, then the cluster's, then the browser's", () => {
    expect(pickLanguage('fr', 'de', ['es'], have)).toBe('fr');
    expect(pickLanguage('', 'de', ['es'], have)).toBe('de');
    expect(pickLanguage('', '', ['nl', 'es-MX', 'de'], have)).toBe('es');
    expect(pickLanguage('', '', ['en-US', 'de'], have)).toBe('en');
    expect(pickLanguage('', '', [], have)).toBe('en');
  });
  it('shows English for a chosen language it has no file for', () => {
    expect(pickLanguage('ja', 'de', ['fr'], have)).toBe('en');
    expect(pickLanguage('', 'ja', ['fr'], have)).toBe('en');
    expect(pickLanguage('', 'pt_BR', [], [...have, 'pt_BR'])).toBe('pt_BR');
  });
  it('reads the cookie among others', () => {
    expect(readCookie('a=1; PVELangCookie=de; PVEAuthCookie=PVE%3Aroot', 'PVELangCookie')).toBe('de');
    expect(readCookie('xPVELangCookie=de', 'PVELangCookie')).toBe('');
    expect(readCookie('PVELangCookie=%', 'PVELangCookie')).toBe('');
  });
  it("writes dates the browser's way in its own languages", () => {
    expect(dateLocale('en', ['en-GB'])).toEqual([]);
    expect(dateLocale('de', ['de-CH', 'en'])).toEqual(['de-CH', 'de']);
    expect(dateLocale('de', ['en-US'])).toEqual(['de']);
  });
  it('fills in values, also ones that look like a place', () => {
    expect(fill('{1} von {0}', [3, '{0}'])).toBe('{0} von 3');
    expect(fill('devices { … } {0}', [])).toBe('devices { … } {0}');
    expect(cut('a \ue000 b \ue001')).toEqual(['a ', 0, ' b ', 1]);
  });
});

describe('finding the text while building', () => {
  const page = (code: string) => translate(code, 'X.svelte')?.code ?? '';
  const script = (code: string) => translate(code, 'x.ts')?.code ?? '';
  it('makes a whole sentence for each choice', () => {
    expect(page("<p>{n} disk{n === 1 ? '' : 's'} left</p>")).toContain('{(n === 1 ? __t("{0} disk left", n) : __t("{0} disks left", n))}');
    expect(script("const x = n + ' min ago';")).toContain('__t("{0} min ago", n)');
  });
  it('keeps elements inside their sentence', () => {
    expect(page('<p>Open <b>{name}</b> to see it.</p>')).toMatch(/__t\("Open \{0\} to see it\."/);
  });
  it('splits separate things at the dot', () => {
    expect(page('<p>Running · up {t}</p>')).toMatch(/__t\("Running"\) \+ " · " \+ __t\("up \{0\}", t\)/);
  });
  it('leaves names, values, commands and code alone', () => {
    expect(script("const a = x === 'running', b = `/nodes/${n}/status`, c = { k: 'name', def: 'local', type: 'select' }, d = ['scsi', 'sata', 'ide'];")).toBe('');
    expect(page('<code>qm unlock 100</code><i class="dot off" style="width:10%"></i>')).toBe('');
  });
  it('translates the label of an option, not its value', () => {
    const s = script("const o = [['stopped', 'Stopped'], ['none', 'none']];");
    expect(s).toContain("['stopped', __t(\"Stopped\")]");
    expect(s).toContain("['none', __t(\"none\")]");
  });
});

describe('the language files', () => {
  const all: Map<string, string[]> = allTexts();
  const holes = (s: string) => (s.match(/\{\d+\}/g) ?? []).sort().join();
  it('are the ones people can choose', () => expect([...languages(), 'en'].sort()).toEqual(Object.keys(LANGUAGES).sort()));
  for (const l of languages() as string[]) {
    const words: Record<string, string> = readLang(l);
    it(`${l}: keeps every value in its sentence`, () => expect(Object.keys(words).filter((k) => holes(k) !== holes(words[k]))).toEqual([]));
  }
  it('leave alone the values that rules.json lists', () => {
    for (const [file, values] of Object.entries<string[]>(RULES.values)) for (const v of values) expect(all.get(v) ?? [], v).not.toContain(file);
  });
});
