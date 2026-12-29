// HA: rules (add, edit, on and off), and turning automatic failover off and on.
import { opt, write } from './api';
import { nodes, allGuests } from './cluster.svelte';
import { changes } from './guestoptions';
import { guestCell, nodeCell, openForm, clean, ident, list, type Field, type Opt, type Vals } from './form.svelte';
import { num, act } from './editors';
import { on, once } from './optionforms';
import { buildPrio, readPrio } from './ha';

const enc = encodeURIComponent;
const name = (sid: string) => { const g = allGuests().find((x) => String(x.vmid) === sid.split(':')[1]); return g ? `${g.name} (${g.vmid})` : sid; };

function fields(is: (v: Vals, t: string) => boolean, r?: any): Field[] {
  const had = String(r?.resources ?? '').split(',').filter(Boolean), prio = readPrio(r?.nodes);
  const all = [...new Set([...nodes().map((n) => n.node!), ...prio.map(([n]) => n)])].sort();
  const node = (v: Vals) => is(v, 'node-affinity');
  return [
    { k: 'resources', label: 'Guests', type: 'multi', cell: (x, l) => (l === x ? null : guestCell(x.split(':')[1])), req: true, def: had.join(','), options: once(async () => {
      const l = ((await opt<any[]>('/cluster/ha/resources')) ?? []).map((x) => x.sid as string);
      return [...new Set([...l, ...had])].map((x): Opt => [x, name(x)]);
    }), check: (x, v) => (is(v, 'resource-affinity') && list(x).length < 2 ? 'Pick at least two.' : undefined), help: 'Only guests that HA protects are listed' },
    { k: 'nodes', label: r?.affinity === 'negative' && r.type === 'node-affinity' ? 'Nodes to stay away from' : 'Nodes', type: 'multi', cell: nodeCell, req: true, show: node, def: prio.map(([n]) => n).join(','), options: all.map((n): Opt => [n, n]) },
    ...all.map((n): Field => ({ k: 'prio_' + n, label: `Priority of ${n}`, show: (v) => node(v) && list(v.nodes).length > 1 && list(v.nodes).includes(n), def: prio.find(([x]) => x === n)?.[1] ?? '', placeholder: '0', check: num(0, 1000), help: 'Higher is preferred' })),
    { k: 'strict', label: 'Only these nodes, even if none of them is left', type: 'check', show: node, def: on(+(r?.strict ?? 0)) },
    { k: 'affinity', label: 'Keep them', type: 'select', show: (v) => is(v, 'resource-affinity'), def: r?.affinity ?? 'positive', options: [['positive', 'together'], ['negative', 'apart']] },
    { k: 'comment', label: 'Note', wide: true, def: r?.comment ?? '' },
    { k: 'on', label: 'In use', type: 'check', def: on(!+(r?.disable ?? 0)) },
  ];
}
const wanted = (type: string, v: Vals) => ({
  resources: v.resources, comment: v.comment, disable: v.on ? '0' : '1',
  ...(type === 'node-affinity' ? { nodes: buildPrio(list(v.nodes), (n) => v['prio_' + n] ?? ''), strict: v.strict ? '1' : '0' } : { affinity: v.affinity }),
});

export const addHaRule = () => openForm({
  title: 'Add an HA rule',
  fields: [
    { k: 'type', label: 'Rule', type: 'select', options: [['node-affinity', 'Prefer certain nodes'], ['resource-affinity', 'Keep guests together / apart']] },
    { k: 'rule', label: 'Name', req: true, check: ident }, ...fields((v, t) => v.type === t),
  ],
  submit: async (v) => { await write('POST', '/cluster/ha/rules', clean({ rule: v.rule, type: v.type, ...changes({}, wanted(v.type, v), { disable: '0', strict: '0' }) })); },
});
export const editHaRule = (r: any) => openForm({
  title: `Edit ${r.rule}`, ok: 'Save', fields: fields((_, t) => t === r.type, r),
  submit: async (v) => {
    const p = changes(r, wanted(r.type, v), { disable: '0', strict: '0' });
    if (Object.keys(p).length) await write('PUT', `/cluster/ha/rules/${enc(r.rule)}`, { type: r.type, ...p });
  },
});
export const toggleHaRule = (r: any) => act('', () => write('PUT', `/cluster/ha/rules/${enc(r.rule)}`, { type: r.type, disable: +(r.disable ?? 0) ? 0 : 1 }), false);

export const disarmHa = () => openForm({
  title: 'Turn off automatic failover?', ok: 'Turn off', danger: () => true,
  intro: 'For work on the network or on several nodes at once. Until you turn it on again, no guest is restarted elsewhere when a node fails, and no node restarts itself when it loses the others.',
  fields: [{ k: 'mode', label: 'Protected guests meanwhile', type: 'select', wide: true, options: [['freeze', "stay as they are; starting and stopping them waits"], ['ignore', 'can be started, stopped and moved by hand']] }],
  submit: async (v) => { await write('POST', '/cluster/ha/status/disarm-ha', { 'resource-mode': v.mode }); },
});
/** Back to Proxmox's default. Easyvisor doesn't offer the way there: turned on wrongly, it restarts healthy nodes. */
export const watchdogOnly = () => act('Use only the watchdog?', () => write('PUT', '/cluster/options', { delete: 'fencing' }), true, 'A node that loses the others restarts itself, and HA then starts its guests elsewhere. This is the Proxmox default. The devices in /etc/pve/ha/fence.cfg stay listed there, but are no longer used.', 'Use the watchdog');
export const armHa = () => act('Turn automatic failover on again?', () => write('POST', '/cluster/ha/status/arm-ha'), true, 'HA takes over the protected guests again, and restarts them elsewhere if their node fails.');
