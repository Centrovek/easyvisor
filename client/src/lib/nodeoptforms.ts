// Forms and actions for a node's options, subscription, services and repositories.
import { opt, write } from './api';
import { openForm, type Opt } from './form.svelte';
import { act, num, remove } from './editors';
import { nodeOptParams, wolOf, placeOf, macCheck, degCheck, keyCheck, offNote, type Repo } from './nodeopts';

const put = (node: string, p: Record<string, string | number>) => write('PUT', `/nodes/${node}/config`, p);
const str = (x: unknown) => (x === undefined || x === null ? '' : String(x));

export const editNodeNotes = (node: string, cfg: any) => openForm({
  title: `Notes for ${node}`, ok: 'Save',
  fields: [{ k: 'description', label: 'Notes (Markdown)', type: 'textarea', def: cfg.description ?? '' }],
  submit: async (v) => { if (v.description || cfg.description) await put(node, { ...(v.description ? { description: v.description } : { delete: 'description' }), ...(cfg.digest ? { digest: cfg.digest } : {}) }); },
});

export const editNodeOptions = (node: string, cfg: any) => {
  const w = wolOf(cfg), l = placeOf(cfg);
  openForm({
    title: `Options of ${node}`, ok: 'Save', intro: 'Empty means the default.',
    fields: [
      { k: 'mac', label: 'Wake-on-LAN: MAC address', def: w.mac ?? '', placeholder: '1a:2b:3c:4d:5e:6f', check: macCheck, help: "Of this node's network card, so other nodes can wake it" },
      { k: 'delay', label: 'Wait before starting guests at boot', unit: 'seconds', def: str(cfg['startall-onboot-delay']), placeholder: '0', check: num(0, 300) },
      { k: 'balloon', label: 'Take memory back from VMs above', unit: '% in use', def: str(cfg['ballooning-target']), placeholder: '80', check: num(0, 100), help: 'Only from VMs with ballooning' },
      { k: 'iface', label: 'Wake-on-LAN: send other nodes\' signals from', def: w['bind-interface'] ?? '', placeholder: 'the usual interface', check: (x) => (/^[A-Za-z0-9_.-]+$/.test(x) ? undefined : 'An interface name, like vmbr0.'), more: true },
      { k: 'broadcast', label: 'Wake-on-LAN: broadcast address', def: w['broadcast-address'] ?? '', placeholder: '255.255.255.255', check: (x) => (/^\d+(\.\d+){3}$/.test(x) ? undefined : 'An IPv4 address.'), more: true },
      { k: 'lat', label: 'Location: latitude', def: l.latitude ?? '', check: degCheck(90), more: true },
      { k: 'lon', label: 'Location: longitude', def: l.longitude ?? '', check: degCheck(180), more: true },
      { k: 'place', label: 'Location: name', def: l.name ?? '', more: true },
    ],
    submit: async (v) => { const p = nodeOptParams(cfg, v); if (Object.keys(p).some((k) => k !== 'digest')) await put(node, p); },
  });
};

export const setSubscription = (node: string) => openForm({
  title: `Subscription key for ${node}`, ok: 'Save key',
  intro: "Each node needs its own key. Proxmox checks it with its shop server, which gets the key and this node's server ID.",
  fields: [{ k: 'key', label: 'Key', req: true, placeholder: 'pve2c-0123456789', check: keyCheck, wide: true }],
  submit: async (v) => { await write('PUT', `/nodes/${node}/subscription`, { key: v.key.trim() }); },
});
export const checkSubscription = (node: string) => act('Checking the subscription', () => write('POST', `/nodes/${node}/subscription`, { force: 1 }), false);
export const delSubscription = (node: string) => remove({ what: 'the subscription key of', name: node, path: `/nodes/${node}/subscription`, body: 'The node loses access to the enterprise repository. You can enter the key again later.' });

export const addRepo = (node: string, repos: any) => {
  const free = (repos['standard-repos'] ?? []).filter((r: any) => r.status === undefined || r.status === null);
  openForm({
    title: `Add a repository on ${node}`, ok: 'Add', intro: 'Where this node gets its updates from. Other repositories can only be added in a shell.',
    warn: (v) => (/test/.test(v.handle ?? '') ? 'Test packages can break the node.' : /enterprise/.test(v.handle ?? '') ? 'Only works with a subscription; without one, checking for updates fails.' : undefined),
    fields: [{ k: 'handle', label: 'Repository', type: 'select', wide: true, req: true, options: free.map((r: any): Opt => [r.handle, r.name]) }],
    submit: async (v) => { await write('PUT', `/nodes/${node}/apt/repositories`, { handle: v.handle, ...(repos.digest ? { digest: repos.digest } : {}) }); },
  });
};
export const toggleRepo = (node: string, r: Repo, digest?: string) => act(r.on ? `Turn off ${r.name} (${r.what}) on ${node}?` : `Turn on ${r.name}`,
  () => write('POST', `/nodes/${node}/apt/repositories`, { path: r.path, index: r.index, enabled: r.on ? 0 : 1, ...(digest ? { digest } : {}) }), r.on, offNote(r), 'Turn off');

/** The last lines a service wrote to the log. */
export async function serviceLog(node: string, x: any): Promise<string[] | null> {
  const unit = encodeURIComponent(x.service ?? x.name);
  const j = await opt<string[]>(`/nodes/${node}/journal?lastentries=300&unit=${unit}`); // picking a unit needs Proxmox VE 9.3
  if (j) return j;
  const since = new Date(Date.now() - 86400e3).toISOString().slice(0, 10);
  return (await opt<{ t: string }[]>(`/nodes/${node}/syslog?service=${unit}&since=${since}&limit=5000`))?.slice(-300).map((l) => l.t) ?? null;
}
