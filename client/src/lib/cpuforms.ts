// Custom CPU models: a base model with features switched on or off.
import { opt, write } from './api';
import { nodes } from './cluster.svelte';
import { changes } from './guestoptions';
import { num } from './editors';
import { openForm, clean, ident, list, type Field, type Opt, type Vals } from './form.svelte';
import { keep, once } from './optionforms';

const PATH = '/cluster/qemu/custom-cpu-models';
/** For versions that don't list their models. */
const BASES = ['kvm64', 'qemu64', 'Haswell', 'Skylake-Server', 'Icelake-Server', 'SapphireRapids', 'EPYC', 'EPYC-Rome', 'EPYC-Milan', 'EPYC-Genoa'];

/** "+aes;-pcid" as two lists, and back. */
export const readCpuFlags = (raw: unknown) => {
  const all = String(raw ?? '').split(';').map((x) => x.trim()).filter(Boolean);
  return { on: all.filter((x) => x[0] === '+').map((x) => x.slice(1)), off: all.filter((x) => x[0] === '-').map((x) => x.slice(1)) };
};
export const buildCpuFlags = (on: string[], off: string[]) => [...on.map((x) => '+' + x), ...off.map((x) => '-' + x)].join(';');
export const cpuName = (cputype: string) => cputype.replace(/^custom-/, '');

type Flag = { name: string; description?: string; 'supported-on'?: string[] };
export function flagLabel(f: Flag, online: string[]) {
  const has = f['supported-on'];
  const where = !has ? '' : online.every((n) => has.includes(n)) ? 'every node' : has.length ? `only ${has.join(', ')}` : 'no node';
  return [f.name, where, f.description].filter(Boolean).join(' · ');
}

function fields(o?: any): Field[] {
  const f = readCpuFlags(o?.flags), base = o?.['reported-model'] ?? 'kvm64';
  const online = nodes().filter((n) => n.status === 'online').map((n) => n.node!);
  const models = once(async (): Promise<Opt[]> => {
    const l = await opt<any[]>(`/nodes/${online[0]}/capabilities/qemu/cpu`);
    return (l?.filter((m) => !m.custom).map((m): Opt => [m.name, m.vendor && m.vendor !== 'default' ? `${m.name} (${String(m.vendor).replace('GenuineIntel', 'Intel').replace('AuthenticAMD', 'AMD')})` : m.name]) ?? BASES.map((m): Opt => [m, m])).filter(([m]) => !/^x86-64-v/.test(m));
  });
  const flags = once(async (): Promise<Opt[]> => {
    const l = (await opt<Flag[]>('/cluster/qemu/cpu-flags?accel=kvm')) ?? [];
    const saved = [...f.on, ...f.off].filter((x) => !l.some((y) => y.name === x)).map((name) => ({ name }));
    return [...l, ...saved].map((x): Opt => [x.name, flagLabel(x, online)]);
  });
  return [
    { k: 'base', label: 'Based on', type: 'select', def: base, options: async () => keep(await models(), base), help: 'Pick one no newer than your oldest processor' },
    { k: 'vendor', label: 'Hyper-V vendor ID', def: o?.['hv-vendor-id'] ?? '', placeholder: 'default', check: (x) => (/^[A-Za-z0-9]{1,12}$/.test(x) ? undefined : 'Up to 12 letters and digits.'), help: 'Some Windows drivers want a certain one', more: true },
    { k: 'on', label: 'Turn on', type: 'multi', def: f.on.join(','), options: flags, help: 'A VM starts only on nodes that have these' },
    { k: 'off', label: 'Turn off', type: 'multi', def: f.off.join(','), options: flags, check: (x, v) => { const both = list(x).filter((y) => list(v.on).includes(y)); return both.length ? `Also turned on: ${both.join(', ')}.` : undefined; } },
    { k: 'phys', label: 'Memory address bits', def: String(o?.['phys-bits'] ?? ''), placeholder: 'default', check: (x) => (x === 'host' ? undefined : num(8, 64)(x)), help: '8 to 64, or host', more: true },
    { k: 'hidden', label: 'Hide from the VM that it is virtual', type: 'check', def: +o?.hidden ? '1' : '', more: true },
  ];
}
const wanted = (v: Vals) => ({ 'reported-model': v.base, flags: buildCpuFlags(list(v.on), list(v.off)), 'hv-vendor-id': v.vendor, 'phys-bits': v.phys, hidden: v.hidden ? '1' : '0' });

export const addCpuModel = () => openForm({
  title: 'Add a custom CPU model',
  fields: [{ k: 'name', label: 'Name', req: true, check: ident, help: 'Used as custom-<name>' }, ...fields()],
  submit: async (v) => { await write('POST', PATH, clean({ cputype: 'custom-' + v.name, 'reported-model': v.base, ...changes({}, wanted(v), { hidden: '0' }) })); },
});
export const editCpuModel = (m: any) => openForm({
  title: `Edit ${cpuName(m.cputype)}`, ok: 'Save',
  intro: 'Running VMs keep the old model until they are stopped and started again.',
  fields: fields(m),
  submit: async (v) => { const p = changes(m, wanted(v), { hidden: '0' }); if (Object.keys(p).length) await write('PUT', `${PATH}/${encodeURIComponent(m.cputype)}`, p); },
});
