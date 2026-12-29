import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Res } from './cluster.svelte';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
const { addPage, addTile, change, chosen, mine, readLinks, readPages, removePage, setHome, webAddress, writeLinks } = await import('./mypages.svelte');
const { onAll } = await import('./backupall');
const { ABOUT_GUESTS, copyOf, dashTiles, ownTiles } = await import('../app/widgets');

const g = (vmid: number, more: Partial<Res> = {}): Res => ({ type: 'lxc', id: `lxc/${vmid}`, vmid, node: 'pve1', ...more });
beforeEach(() => { mine.pages = []; mine.home = ''; store.clear(); });

describe('which guests a tile is about', () => {
  it('goes by tag, so a new guest joins by itself', () => {
    const w = { by: 'tag' as const, v: ['media', 'tv'] };
    expect([g(1, { tags: 'web;media' }), g(2, { tags: 'medial' }), g(3), g(4, { tags: 'tv' })].map((x) => chosen(w, x))).toEqual([true, false, false, true]);
  });
  it('goes by ID, node or pool', () => {
    expect(chosen({ by: 'pick', v: ['101'] }, g(101))).toBe(true);
    expect(chosen({ by: 'pick', v: ['101'] }, g(1010))).toBe(false);
    expect(chosen({ by: 'node', v: ['pve2'] }, g(1))).toBe(false);
    expect(chosen({ by: 'pool', v: ['home'] }, g(1, { pool: 'home' }))).toBe(true);
    expect(chosen({ by: 'pool', v: ['home'] }, g(1))).toBe(false);
  });
  it('is every guest when nothing was chosen', () => { expect(chosen(undefined, g(1)) && chosen({ by: 'all', v: [] }, g(1))).toBe(true); });
});

describe('links', () => {
  it('reads one per line, with or without a name', () => {
    expect(readLinks('Jellyfin | http://10.0.0.20:8096\n\nhttps://photos.example/\n10.0.0.5:8080')).toEqual({ links: [
      { text: 'Jellyfin', href: 'http://10.0.0.20:8096/' }, { text: 'photos.example', href: 'https://photos.example/' }, { text: '10.0.0.5:8080', href: 'http://10.0.0.5:8080/' }] });
  });
  it('takes web addresses only, never something that runs', () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'JavaScript://x/%0aalert(1)', 'ftp://a', '', 'a b']) expect(webAddress(bad) && readLinks(bad).links.length, bad).toBeFalsy();
    expect(readLinks('x | javascript:alert(1)').bad).toBe('x | javascript:alert(1)');
  });
  it('writes them back as they were read', () => { const { links } = readLinks('A | b | http://a.example/'); expect(links[0].text).toBe('A | b'); expect(readLinks(writeLinks(links)).links).toEqual(links); });
});

describe('keeping pages', () => {
  it('comes back as it was saved', () => {
    const p = addPage({ name: 'Media', which: { by: 'tag', v: ['media'] }, tiles: [{ k: 'glist', cols: ['cpu'] }, { k: 'note', text: 'hi', w: 310 }] });
    addTile(p.id, { k: 'store', stores: ['nfs'] });
    expect(readPages(store.get('ev_pages')!)).toEqual(JSON.parse(JSON.stringify(mine.pages)));
    expect(new Set(mine.pages[0].tiles.map((t) => t.id)).size).toBe(3);
  });
  it('leaves out what does not belong there', () => {
    expect(readPages('nonsense')).toEqual([]);
    expect(readPages(null)).toEqual([]);
    const [p] = readPages(JSON.stringify([{ id: 'a', name: 'A', tiles: [null, { k: 'links', w: 77, links: [{ text: 'x', href: 'javascript:alert(1)' }], acts: ['destroy', 'start'] }] }, { id: '../x', name: 'B', tiles: [] }, { id: 'c' }]));
    expect(p.tiles).toMatchObject([{ k: 'links', w: 0, links: [], acts: ['start'] }]);
    expect(readPages(JSON.stringify([{ id: '../x', name: 'B' }]))).toEqual([]);
  });
  it('a deleted page is no longer where Easyvisor opens', () => {
    const p = addPage({ name: 'A', tiles: [] });
    setHome(`my/${p.id}`);
    expect(store.get('ev_home')).toBe(`my/${p.id}`);
    removePage(p.id);
    expect([mine.home, mine.pages.length, store.has('ev_home')]).toEqual(['', 0, false]);
  });
  it('says so when the browser keeps nothing', () => {
    const p = addPage({ name: 'A', tiles: [] });
    vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => { throw new Error('full'); });
    change(p.id, (x) => { x.name = 'B'; });
    expect(mine.lost).toBe(true);
  });
});

it('every tile of the dashboards can stand on a page of one\'s own', () => {
  for (const kind of ['hv', 'vm', 'ct'] as const) for (const k of Object.keys(dashTiles(kind))) expect(ownTiles, k).toHaveProperty(k);
  for (const k of ABOUT_GUESTS) expect(ownTiles).toHaveProperty(k);
  expect(copyOf('vm').every((t) => t.of === 'vm')).toBe(true);
});
it('backs up only to storage that every node reaches', () => { expect(onAll([['a', 'nfs'], ['nfs', 'b']])).toEqual(['nfs']); expect(onAll([])).toEqual([]); });
