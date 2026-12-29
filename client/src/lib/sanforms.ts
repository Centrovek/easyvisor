// Forms for multipath: joining the several paths to one LUN into one device.
import { get, write, waitTask, taskOk } from './api';
import { nodes } from './cluster.svelte';
import { openForm, type Opt, type Vals } from './form.svelte';
import { act, num, remove } from './editors';
import { entryParams, wwidCheck, aliasCheck } from './san';
import { size } from './format';

const W = '/cluster/multipath/wwid';

/** Add an entry, or change one if `wwid` is given. */
export async function editMultipath(luns: any[], wwid?: string) {
  let old: any;
  if (wwid) {
    try { old = await get(`${W}/${encodeURIComponent(wwid)}`); } catch (e) { return act('Reading the entry', async () => { throw e; }, false); }
  }
  const all = nodes().map((n) => n.node!);
  const on = old?.nodes ? String(old.nodes).split(',') : all;
  const retry = String(old?.['no-path-retry'] ?? '');
  const free = luns.filter((l) => !l.explicit && !l.native);
  openForm({
    title: wwid ? `Multipath for ${old.alias ?? wwid}` : 'Combine the paths to a LUN', ok: wwid ? 'Save' : 'Add',
    intro: wwid ? undefined : 'When a node reaches the same LUN over several cables or addresses, multipath makes them one device that keeps working if a path fails. LUNs of an iSCSI storage with multipath on don\'t need this.',
    fields: [
      ...(wwid ? [] : [
        { k: 'lun', label: 'LUN', type: 'select' as const, wide: true, def: free[0]?.wwid ?? '', options: [...free.map((l): Opt => [l.wwid, `${l.name ?? l.wwid}${l.size ? `, ${size(l.size)}` : ''}`]), ['', 'another one, by its WWID'] as Opt] },
        { k: 'wwid', label: 'WWID', req: true, wide: true, show: (v: Vals) => !v.lun, check: wwidCheck, help: 'In the LUN list on a node\'s SAN page' }]),
      { k: 'alias', label: 'Name', def: old?.alias ?? '', placeholder: 'the WWID', check: aliasCheck },
      { k: 'expected', label: 'Paths each node should have', def: old?.['paths-expected'] ? String(old['paths-expected']) : '', check: num(1, 1024), help: 'Fewer is reported as a problem' },
      { k: 'retry', label: 'When every path is down', type: 'select', def: /^\d+$/.test(retry) ? 'n' : retry, options: [['', 'the default'], ['queue', 'wait until one is back'], ['fail', 'give an error at once'], ['n', 'try a number of times']], more: true },
      { k: 'tries', label: 'Tries', def: /^\d+$/.test(retry) ? retry : '12', req: true, show: (v) => v.retry === 'n', check: num(1), more: true },
      { k: 'allnodes', label: 'On every node', type: 'check', def: old?.nodes ? '' : '1' },
      ...all.map((n) => ({ k: 'n_' + n, label: n, type: 'check' as const, def: on.includes(n) ? '1' : '', show: (v: Vals) => !v.allnodes })),
    ],
    submit: async (v) => {
      const p = entryParams(v, all, old);
      if (wwid) await write('PUT', `${W}/${encodeURIComponent(wwid)}`, p);
      else await write('POST', W, { wwid: v.lun || v.wwid, ...p });
    },
  });
}
export const delMultipath = (e: any, usedBy?: string) => remove({ what: 'multipath entry', name: e.alias ?? e.wwid, path: `${W}/${encodeURIComponent(e.wwid)}`, typed: !!usedBy,
  body: usedBy ? `The storage ${usedBy} is on this LUN. It can lose its protection against a failed path, or stop working.` : 'Its paths are no longer combined, unless an iSCSI storage with multipath uses it.' });

export async function editOverrides() {
  let old: any;
  try { old = await get('/cluster/multipath/overrides'); } catch (e) { return act('Reading the settings', async () => { throw e; }, false); }
  openForm({
    title: 'Hardware settings for multipath', ok: 'Save',
    intro: "Sections for multipath.conf that your storage's maker asks for, such as devices { … }. They apply on every node.",
    warn: 'A mistake here can cut every node off from its SAN storage.',
    fields: [{ k: 'text', label: 'Settings', type: 'textarea', def: old?.overrides ?? '', accept: '.conf,.txt' }],
    submit: async (v) => { await write('PUT', '/cluster/multipath/overrides', { ...(v.text.trim() ? { overrides: v.text } : {}), ...(old?.digest ? { digest: old.digest } : {}) }); },
  });
}
/** Drop one connection to an NVMe over Fabrics server. Proxmox refuses if it is the last one to something in use. */
export const disconnectNvme = (node: string, c: any) => act(`Disconnect ${c.controller}?`, async () => {
  const q = new URLSearchParams({ ...(c.portal ? { portal: c.portal } : {}), ...(c.subsysnqn ? { subsysnqn: c.subsysnqn } : {}) });
  const st = await waitTask(node, await write<string>('DELETE', `/nodes/${node}/san/nvmeof/controller/${encodeURIComponent(c.controller)}?${q}`));
  if (!taskOk(st)) throw new Error(st);
}, true, `The connection to ${c.portal ?? 'the server'}. ${c['used-by-storage'] ? `The storage ${c['used-by-storage']} connects again by itself if it still lists this address.` : 'Proxmox refuses if something in use has no other path.'}`);
