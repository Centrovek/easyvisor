// The dialogs of people's own pages: a new page, a page's settings, and what a
// tile shows.
import { cluster, guests, nodes } from './cluster.svelte';
import { ask } from './confirm.svelte';
import { guestCell, list, nodeCell, openForm, withSaved, type Field, type Opt, type Vals } from './form.svelte';
import { fullest, kindName, storeKey } from './storageview';
import { addPage, addTile, change, mine, myPage, pathOf, readLinks, removePage, setHome, tagsOfGuest, writeLinks, type Doing, type MyPage, type MyTile, type Pin, type Which } from './mypages.svelte';
import { ABOUT_GUESTS, copyOf, ownTiles, TITLE, type Dash } from '../app/widgets';
import { go } from '../app/router.svelte';

const one = (l: (string | undefined)[]): string[] => [...new Set(l)].filter((x): x is string => !!x).sort((a, b) => a.localeCompare(b));
const same = (l: string[]): Opt[] => l.map((x): Opt => [x, x]);

/** Which guests: one choice, and what belongs to it. `extra` are choices only this dialog has. */
function whichFields(now: Which | undefined, first: string, extra: Opt[] = []): Field[] {
  const saved = (by: Which['by']) => (now?.by === by ? now.v : []);
  const pick = (by: Which['by'], label: string, l: () => Opt[], help?: string, cell?: Field['cell']): Field => ({ cell, k: by, label, type: 'multi', req: true, help, show: (v) => v.by === by, def: saved(by).join(','), options: () => withSaved(l(), saved(by)) });
  return [
    { k: 'by', label: 'Which guests', type: 'select', wide: true, def: now?.by ?? first, options: [...extra, ['all', 'All guests'], ['tag', 'With a tag'], ['pick', 'Picked one by one'], ['node', 'On a node'], ['pool', 'In a pool']] },
    pick('tag', 'Tags', () => same(one(guests().flatMap(tagsOfGuest))), 'New guests with the tag join by themselves.'),
    pick('pick', 'Guests', () => guests().map((g): Opt => [String(g.vmid), `${g.name ?? g.vmid} (${g.vmid})`]), undefined, guestCell),
    pick('node', 'Nodes', () => same(nodes().map((n) => n.node!)), 'Guests that move away leave the list, and those that arrive join it.', nodeCell),
    pick('pool', 'Pools', () => same(one(guests().map((g) => g.pool)))),
  ];
}
const whichOf = (v: Vals): Which | undefined => (v.by === 'page' ? undefined : { by: v.by as Which['by'], v: v.by === 'all' ? [] : list(v[v.by]) });

const NAME: Field = { k: 'name', label: 'Name', req: true, wide: true, placeholder: 'Media' };
const HOME: Field = { k: 'home', label: 'Open Easyvisor on this page', type: 'check' };

/** Asks for a name and what to start with. With `tile`, the page starts with that tile. */
export function newPage(tile?: Pin) {
  const open = (p: MyPage, home: string) => { if (home) setHome(pathOf(p)); go(pathOf(p)); };
  openForm({
    title: 'New page', intro: 'It shows up in the side menu under My pages, in this browser.',
    fields: [NAME,
      ...(tile ? [] : [
        { k: 'start', label: 'Start with', type: 'select', wide: true, options: [['guests', 'Some of my guests: a list, graphs, storage and backups'], ['copy', 'A copy of a dashboard'], ['empty', 'An empty page']] },
        { k: 'dash', label: 'Dashboard', type: 'select', wide: true, show: (v) => v.start === 'copy', options: Object.entries(TITLE) },
      ] satisfies Field[]), HOME],
    ok: (v) => (v.start === 'guests' && !tile ? 'Next: pick the guests' : 'Create page'),
    submit: async (v) => {
      const name = v.name.trim();
      if (tile || v.start !== 'guests') return open(addPage({ name, tiles: tile ? [tile] : v.start === 'copy' ? copyOf(v.dash as Dash) : [] }), v.home);
      openForm({
        title: name, intro: 'Every tile on the page is about these guests, until you give one its own.',
        fields: whichFields(undefined, guests().some((g) => tagsOfGuest(g).length) ? 'tag' : 'pick'), ok: 'Create page',
        submit: async (w) => open(addPage({ name, which: whichOf(w), tiles: [{ k: 'glist' }, { k: 'lcpu', w: 230 }, { k: 'lmem', w: 230 }, { k: 'store', w: 230 }, { k: 'backups', w: 230 }] }), v.home),
      });
    },
  });
}

/** `before` runs just before the page changes, so that Undo can put it back. */
export function pageSettings(p: MyPage, before = () => {}) {
  openForm({
    title: 'Page settings', ok: 'Save',
    fields: [{ ...NAME, def: p.name }, ...whichFields(p.which, 'all'), { ...HOME, def: mine.home === pathOf(p) ? '1' : '' }],
    submit: async (v) => {
      const name = v.name.trim(), which = whichOf(v);
      if (name !== p.name || JSON.stringify(which) !== JSON.stringify(p.which)) { before(); change(p.id, (x) => { x.name = name; x.which = which; }); }
      if (v.home) setHome(pathOf(p)); else if (mine.home === pathOf(p)) setHome('');
    },
  });
}

export async function deletePage(p: MyPage) {
  if (!(await ask({ level: 'quick', title: `Delete the page ${p.name}?`, body: "Only the page goes. The guests on it aren't touched.", ok: 'Delete', danger: true }))) return;
  removePage(p.id); go('dash');
}

/** The columns a list of guests can have, in their order. */
export const COLUMNS: Opt[] = [['cpu', 'CPU'], ['memoryShare', 'Memory'], ['node', 'Hypervisor'], ['uptime', 'Uptime'], ['net', 'Network'], ['io', 'Disk'], ['tags', 'Tags'], ['backup', 'Last backup']];
export const FIRST_COLUMNS = ['cpu', 'memoryShare', 'node', 'uptime'];
const DOING: Opt[] = [['start', 'Start all'], ['shutdown', 'Shut down all'], ['reboot', 'Restart all'], ['backup', 'Back up now']];
export const doingName = (d: Doing) => DOING.find(([k]) => k === d)![1];

/** What a tile shows. `save` gets the changed tile, and whether its guests are for the whole page. */
export function tileSettings(t: MyTile, page: MyPage, save: (t: MyTile, all: boolean) => void) {
  const about = ABOUT_GUESTS.has(t.k), stores = t.k === 'storage' || t.k === 'store';
  openForm({
    title: `Settings: ${t.title || ownTiles[t.k]?.t || ''}`, ok: 'Save',
    fields: [
      { k: 'title', label: 'Title', wide: true, def: t.title ?? '', placeholder: ownTiles[t.k]?.t },
      ...(t.k === 'links' ? [{ k: 'links', label: 'Links', type: 'textarea', def: writeLinks(t.links), placeholder: 'Jellyfin | http://10.0.0.20:8096', help: 'One per line: a name, a | and the web address. They open in a new tab.', check: (x) => { const { bad } = readLinks(x); if (bad) return `Not a web address: ${bad}`; } },
        { k: 'acts', label: 'Buttons', type: 'multi', options: DOING, def: (t.acts ?? []).join(','), help: 'They work on the guests chosen below.' }] satisfies Field[] : []),
      ...(t.k === 'note' ? [{ k: 'text', label: 'Text', type: 'textarea', def: t.text ?? '', help: 'Markdown works: **bold**, # heading, - list.' }] satisfies Field[] : []),
      ...(stores ? [{ k: 'stores', label: 'Storages', type: 'multi', def: (t.stores ?? []).join(','), help: t.k === 'store' ? 'None ticked shows the three fullest.' : 'None ticked shows all.',
        options: () => withSaved(fullest(cluster.resources.filter((r) => r.type === 'storage'), nodes()).map((s): Opt => [keyOfStore(s), `${s.storage}${s.node ? ` on ${s.node}` : ''} · ${kindName(s.type)}`]).sort((a, b) => a[1].localeCompare(b[1])), t.stores ?? []) }] satisfies Field[] : []),
      ...(about ? whichFields(t.which, 'page', [['page', "The page's guests"]]) : []),
      ...(t.k === 'glist' ? [{ k: 'cols', label: 'Columns', type: 'multi', options: COLUMNS, def: (t.cols ?? FIRST_COLUMNS).join(',') }] satisfies Field[] : []),
      ...(about ? [{ k: 'all', label: 'Use these guests for every tile on this page', type: 'check', show: (v) => v.by !== 'page' }] satisfies Field[] : []),
    ],
    submit: async (v) => save({ ...t, title: v.title.trim() || undefined,
      ...(about ? { which: whichOf(v) } : {}), ...(stores ? { stores: list(v.stores).length ? list(v.stores) : undefined } : {}),
      ...(t.k === 'glist' ? { cols: list(v.cols) } : {}), ...(t.k === 'links' ? { links: readLinks(v.links).links, acts: list(v.acts) as Doing[] } : {}), ...(t.k === 'note' ? { text: v.text } : {}) }, !!v.all),
  });
}
export const keyOfStore = (s: { storage: string; node?: string }) => storeKey({ storage: s.storage, shared: !s.node }, s.node);

/** Put a copy of a tile on a page. */
export function putOn(pageId: string, t: Pin) { if (myPage(pageId)) addTile(pageId, t); }
