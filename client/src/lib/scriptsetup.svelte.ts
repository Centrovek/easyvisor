// What has to be read and accepted before the first community script runs, and
// what the install form starts with. Kept in this browser.
import { myBridges, online, storages } from './creators';
import { openForm, type Opt } from './form.svelte';

/** Goes up when the warnings change enough to be read again. */
export const TERMS = 1;
export type Setup = { terms: number; at: number; stats: 'yes' | 'no'; storage: string; templates: string; bridge: string; keys: string; how: 'task' | 'shell' };
const KEY = 'ev_cs_setup';
const START: Setup = { terms: 0, at: 0, stats: 'no', storage: '', templates: '', bridge: '', keys: '', how: 'task' };

function read(): Setup {
  try { return { ...START, ...JSON.parse(localStorage[KEY]) }; } catch { return { ...START }; }
}
export const setup = $state<Setup>(read());
const save = (s: Partial<Setup>) => { Object.assign(setup, s); try { localStorage[KEY] = JSON.stringify(setup); } catch { /* kept until the page closes */ } };

export const accepted = () => setup.terms >= TERMS;
export const accept = () => save({ terms: TERMS, at: Date.now() });
export const withdraw = () => save({ terms: 0, at: 0 });

/** Choices from every node that is on: a storage or network can be on some of them only. */
const everywhere = async (f: (node: string) => Promise<Opt[]>): Promise<Opt[]> => {
  const all = (await Promise.all(online().map(([n]) => f(n)))).flat();
  return [['', 'the first one that fits'], ...new Map(all.map(([v]) => [v, [v, v] as Opt])).values()];
};
export const editSetup = () => openForm({
  title: 'Defaults for community scripts', ok: 'Save',
  intro: 'What the install form starts with. Each can still be changed for a single install.',
  fields: [
    { k: 'storage', label: 'Disk storage', type: 'select', def: setup.storage, options: () => everywhere((n) => storages(n, 'rootdir')) },
    { k: 'templates', label: 'Template storage', type: 'select', def: setup.templates, options: () => everywhere((n) => storages(n, 'vztmpl')) },
    { k: 'bridge', label: 'Network', type: 'select', def: setup.bridge, options: () => everywhere(myBridges) },
    { k: 'how', label: 'How to run', type: 'select', def: setup.how, options: [['task', 'as a Proxmox task'], ['shell', 'in a shell']] },
    { k: 'keys', label: 'SSH public key', type: 'textarea', def: setup.keys, help: 'For root in new containers', check: (x) => (oneKey(x) ? undefined : 'One public key, on one line.') },
    { k: 'stats', label: "Send statistics to the scripts' makers", type: 'check', def: setup.stats === 'yes' ? '1' : '', help: 'Which script ran, the system and sizes chosen, and whether it worked. The scripts keep this choice on each node, for everyone there' },
  ],
  submit: async (v) => save({ storage: v.storage, templates: v.templates, bridge: v.bridge, how: v.how as Setup['how'], keys: v.keys.trim(), stats: v.stats ? 'yes' : 'no' }),
});
export const oneKey = (x: string) => /^(ssh-|ecdsa-|sk-)[a-z0-9@.-]+ [A-Za-z0-9+/=]+( [^\n]*)?$/.test(x.trim());
