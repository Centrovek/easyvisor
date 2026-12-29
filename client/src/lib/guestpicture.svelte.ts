// Which picture each guest shows on its card. It takes the guest's settings,
// which Proxmox gives one guest at a time, so they are read only for cards, a
// few at once, and what came of it is kept in this browser.
import { opt } from './api';
import type { Res } from './cluster.svelte';
import { openForm } from './form.svelte';
import { putCfg, type G } from './editors';
import { agentOn } from './guestoptions';
import { type GuestCfg, osNames, picturesOf, pickedOf, srcsOf, typedPicture, withPicked } from './guestpicture';
import { INFO } from './scriptinfo.gen';

/** `os`: what the guest agent said. `by`: the name and tags then, as other ones can mean another picture. */
type Kept = { at: number; by: string; refs: string[]; os?: string };
const KEY = 'ev_guest_pictures', FRESH = 10 * 60e3, AT_ONCE = 4, MOST = 1000;
const read = (): Record<string, Kept> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { return {}; } };
const known = $state<{ all: Record<string, Kept> }>({ all: read() });
let due: ReturnType<typeof setTimeout> | undefined;
function keep(id: string, k: Kept) {
  known.all[id] = k;
  clearTimeout(due);
  due = setTimeout(() => {
    const l = Object.entries(known.all).sort((a, b) => b[1].at - a[1].at).slice(0, MOST);
    try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(l))); } catch { /* private windows may refuse */ }
  }, 500);
}

const byOf = (g: Res) => `${g.name ?? ''} ${g.tags ?? ''}`;
const waiting = new Map<string, Res>();
const tried = new Map<string, number>();
let busy = 0;
async function next() {
  if (busy >= AT_ONCE) return;
  const [id, g] = waiting.entries().next().value ?? [];
  if (!id || !g) return;
  waiting.delete(id); busy++;
  try {
    const base = `/nodes/${g.node}/${g.type}/${g.vmid}`, cfg = await opt<GuestCfg & { agent?: string }>(`${base}/config`, 15000);
    if (!cfg) return;
    let os = known.all[id]?.os;
    // a VM's settings only say "Linux"; its agent knows which one
    if (g.type === 'qemu' && g.status === 'running' && agentOn(cfg.agent)) os = (await opt<{ result?: { id?: string } }>(`${base}/agent/get-osinfo`, 5000))?.result?.id ?? os;
    keep(id, { at: Date.now(), by: byOf(g), refs: picturesOf(g.type as 'lxc' | 'qemu', { ...cfg, tags: cfg.tags ?? g.tags }, os), ...(os ? { os } : {}) });
  } finally { busy--; void next(); }
}

/** The addresses to try for a guest's picture; none while it isn't known. */
export function guestPicture(g: Res): string[] {
  const id = String(g.vmid), k = known.all[id];
  if (g.node && (!k || k.by !== byOf(g) || Date.now() - k.at > FRESH) && Date.now() - (tried.get(id) ?? 0) > 60e3) {
    tried.set(id, Date.now()); waiting.set(id, g);
    for (let i = busy; i < AT_ONCE; i++) queueMicrotask(next);
  }
  return k ? srcsOf(k.refs) : [];
}
/** What the guest agent said the system is, when that was asked. */
export const saidOf = (vmid: string | number) => known.all[String(vmid)]?.os;

// ---- picking one ------------------------------------------------------------------

const apps = [...new Map(INFO.filter(([, , , icon]) => icon).map(([, name, , icon]) => [`icon:${icon}`, name])).entries()].sort((a, b) => a[1].localeCompare(b[1])) as [string, string][];
const systems = osNames.map(([k, name]) => [`os:${k}`, name] as [string, string]);
const nameOf = (ref: string) => [...systems, ...apps].find(([k]) => k === ref)?.[1] ?? ref.replace(/^icon:/, '');
/** What the picture is, for the guest's options. */
export const pictureWords = (cfg: GuestCfg) => { const p = pickedOf(cfg.description); return p ? nameOf(p) : 'automatic'; };

export function pickPicture(g: G, cfg: GuestCfg, done: () => void) {
  const now = pickedOf(cfg.description), listed = !now || [...systems, ...apps].some(([k]) => k === now);
  openForm({
    title: `Picture of ${g.name ?? g.vmid}`, ok: 'Save',
    intro: 'Automatic takes the app a community script installed, or else the operating system. The choice is kept in the guest\'s notes, where it doesn\'t show.',
    fields: [
      { k: 'pic', label: 'Picture', type: 'select', wide: true, def: listed ? now : 'other', options: [['', 'Automatic'], ['other', 'Another one…'], ...systems, ...apps] },
      { k: 'other', label: 'Name or address', wide: true, req: true, def: listed ? '' : now.replace(/^icon:/, ''), placeholder: 'home-assistant', show: (v) => v.pic === 'other',
        help: 'A name from selfh.st/icons, or the address of a picture (https://). Everyone who sees the card loads it from there.', check: (x) => (typedPicture(x) ? undefined : 'Neither a name nor an https address.') },
    ],
    submit: async (v) => {
      const pic = v.pic === 'other' ? typedPicture(v.other)! : v.pic;
      // the notes as they are now, so that nobody's change to them is lost
      const at = `/nodes/${g.node}/${g.type}/${g.vmid}/config`, cur = await opt<any>(at);
      if (!cur) throw new Error("Couldn't read the guest's notes just now.");
      const d = withPicked(cur.description, pic);
      return putCfg(g, { ...(d ? { description: d } : { delete: 'description' }), ...(cur.digest ? { digest: cur.digest } : {}) });
    },
    done: () => { tried.delete(String(g.vmid)); if (known.all[String(g.vmid)]) known.all[String(g.vmid)].at = 0; done(); },
  });
}
