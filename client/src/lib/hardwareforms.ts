// The forms for a guest's CPU and memory, and a VM's CPU flags, audio device,
// random number generator and shared folders. What they write is built in
// hardware.ts, and only what changed is sent.
import { opt } from './api';
import { nodes } from './cluster.svelte';
import { putCfg, num, type G } from './editors';
import { openForm, clean, type Field, type Opt, type Vals } from './form.svelte';
import { parse, prop, flag } from './devices';
import { changes, readHotplug } from './guestoptions';
import { keep, on, once, isRoot } from './optionforms';
import { cpuType, cpuTypes, buildCpuType, readFlags, buildFlags, cpuListCheck, limitCheck, weightCheck, buildAudio, hasSpice, readRng, buildRng, shareName, buildShare, type CpuModel } from './hardware';

const who = (g: G) => g.name ?? String(g.vmid);
const save = async (g: G, cfg: any, want: Record<string, string | undefined>, defaults?: Record<string, string>) => {
  const p = changes(cfg, want, defaults);
  return Object.keys(p).length ? putCfg(g, p) : undefined;
};
const saveOne = async (g: G, cfg: any, key: string, value: string) => (value === String(cfg[key]) ? undefined : putCfg(g, clean({ [key]: value, digest: cfg.digest })));
const threads = (node: string) => nodes().find((n) => n.node === node)?.maxcpu;
const query = (o: Record<string, string | undefined>) => { const q = new URLSearchParams(clean(o) as Record<string, string>).toString(); return q ? '?' + q : ''; };

// ---- CPU and memory --------------------------------------------------------------------

export const editResources = (g: G, cfg: any) => {
  const ct = g.type === 'lxc', max = threads(g.node), type = cpuType(cfg.cpu);
  const str = (k: string) => String(cfg[k] ?? '');
  const total = (v: Vals) => (+v.cores || 1) * (+v.sockets || 1);
  const types = once(async () => cpuTypes(await opt<CpuModel[]>(`/nodes/${g.node}/capabilities/qemu/cpu${query({ arch: cfg.arch })}`)));
  const field: Record<string, Field> = {
    cores: { k: 'cores', label: 'CPU cores', def: str('cores') || (ct ? '' : '1'), req: !ct, check: num(1, 512), help: ct ? 'Empty: all of the node' : 'In each socket' },
    memory: { k: 'memory', label: 'Memory', unit: 'MB', def: str('memory') || '512', req: true, check: num(16) },
    limit: { k: 'cpulimit', label: 'CPU limit', unit: 'cores', def: str('cpulimit'), placeholder: 'no limit', check: limitCheck(ct ? 8192 : 128), help: 'The most CPU time it gets, however many cores it sees', more: true },
    weight: { k: 'cpuunits', label: 'CPU weight', def: str('cpuunits'), placeholder: '100', check: weightCheck(cfg.cpuunits, ct ? 8 : 1), help: 'Its share when the node is busy: 200 gets twice as much as 100', more: true },
  };
  openForm({
    title: `${ct ? 'Resources' : 'CPU and memory'} of ${who(g)}`, ok: 'Save',
    intro: ct ? 'Containers take new limits right away.' : 'A running VM takes a new CPU limit and weight right away, and more memory if hotplug is on for it. The rest waits for its next restart.',
    warn: (v) => (ct ? undefined
      : max && total(v) > max ? `${g.node} has ${max} CPU threads, and Proxmox doesn't start a VM with more cores than that.`
        : v.cpu === 'host' && type !== 'host' && nodes().length > 1 ? 'With the type "host", the VM can move while running only between nodes with the same CPU.' : undefined),
    fields: ct ? [field.cores, field.memory, { k: 'swap', label: 'Swap', unit: 'MB', def: str('swap') || '512', req: true, check: num(0) }, field.limit, field.weight] : [
      field.cores,
      { k: 'sockets', label: 'CPU sockets', def: str('sockets') || '1', req: true, check: num(1, 64), help: 'One is right for nearly every VM' },
      { k: 'cpu', label: 'CPU type', type: 'select', wide: true, def: type, options: async () => keep(await types(), type), help: 'The VM won\'t start on a node whose CPU can\'t do what the type promises' },
      field.memory,
      { k: 'balloon', label: 'Minimum memory (ballooning)', unit: 'MB', def: str('balloon'), check: num(0), help: '0 turns ballooning off; empty = same as memory' },
      field.limit, field.weight,
      { k: 'vcpus', label: 'Cores switched on', def: str('vcpus'), placeholder: 'all', more: true,
        help: 'The rest can be switched on while it runs, if hotplug is on for CPU cores', check: (x, v) => num(1)(x) ?? (+x > total(v) ? `It has only ${total(v)}.` : undefined) },
      ...(isRoot() ? [{ k: 'affinity', label: 'Run only on these CPUs', def: str('affinity'), placeholder: 'any', help: `CPU numbers of ${g.node}, like 0-3,8`, check: (x: string) => (x === str('affinity') ? undefined : cpuListCheck(x, max)), more: true }] : []),
    ],
    submit: (v) => save(g, cfg, ct ? { cores: v.cores, memory: v.memory, swap: v.swap, cpulimit: v.cpulimit, cpuunits: v.cpuunits } : {
      cores: v.cores, sockets: v.sockets, memory: v.memory, balloon: v.balloon, cpulimit: v.cpulimit, cpuunits: v.cpuunits, vcpus: v.vcpus,
      affinity: v.affinity?.replace(/\s/g, ''), cpu: buildCpuType(cfg.cpu, v.cpu),
    }, { memory: '512', cpulimit: '0', cpuunits: '100', ...(ct ? { swap: '512' } : { cores: '1', sockets: '1' }) }),
  });
};

type CpuFlag = { name: string; description?: string; 'supported-on'?: string[] };
/** For Proxmox versions that can't list the flags themselves. */
const FLAGS: CpuFlag[] = [
  { name: 'aes', description: 'Fast AES encryption.' },
  { name: 'pdpe1gb', description: 'Lets the VM use 1 GB memory pages.' },
  { name: 'pcid', description: 'Makes the Meltdown fix cost less on older Intel CPUs.' },
  { name: 'spec-ctrl', description: 'Better Spectre protection with Intel CPUs.' },
  { name: 'ssbd', description: 'Speculative Store Bypass protection for Intel CPUs.' },
  { name: 'md-clear', description: 'Tells the VM whether the MDS flaw is fixed.' },
  { name: 'ibpb', description: 'Better Spectre protection with AMD CPUs.' },
  { name: 'virt-ssbd', description: 'Speculative Store Bypass protection for AMD CPUs.' },
  { name: 'amd-ssbd', description: 'Makes that protection faster; use it with virt-ssbd.' },
  { name: 'amd-no-ssb', description: 'Tells the VM that the AMD CPU doesn\'t have that flaw.' },
  { name: 'hv-tlbflush', description: 'Faster Windows on a busy node. Can crash it on old CPUs.' },
  { name: 'hv-evmcs', description: 'Faster virtual machines inside a Windows VM. Intel only.' },
];

export const editCpuFlags = async (g: G, cfg: any) => {
  const now = readFlags(cfg.cpu);
  const known = (await opt<CpuFlag[]>(`/nodes/${g.node}/capabilities/qemu/cpu-flags${query({ arch: cfg.arch, accel: cfg.kvm === 0 ? 'tcg' : undefined })}`)) ?? FLAGS;
  const on = (f: CpuFlag) => f['supported-on'];
  const list = [...known.filter((f) => now[f.name] || f.name === 'nested-virt' || on(f)?.length !== 0), ...Object.keys(now).filter((n) => !known.some((f) => f.name === n)).map((name): CpuFlag => ({ name, description: `Not known to ${g.node}; the VM may not start with it.` }))];
  openForm({
    title: `CPU flags of ${who(g)}`, ok: 'Save',
    intro: list.length ? 'Single CPU features to switch on or off. The CPU type already picks sensible ones, so most VMs need nothing here. Changes apply at the next restart.' : 'Proxmox has no flags to change for this kind of CPU.',
    warn: (v) => { const bad = list.filter((f) => v['f_' + f.name] === '+' && now[f.name] !== '+' && on(f) && !on(f)!.includes(g.node)); return bad.length ? `${g.node} doesn't support ${bad.map((f) => f.name).join(', ')}, so the VM may not start there.` : undefined; },
    fields: list.map((f): Field => ({ k: 'f_' + f.name, label: f.name === 'nested-virt' ? 'Virtual machines inside this VM (nested-virt)' : f.name, type: 'select', def: now[f.name] ?? '', options: [['', 'as in the CPU type'], ['+', 'on'], ['-', 'off']], help: f.description })),
    submit: (v) => save(g, cfg, { cpu: buildFlags(cfg.cpu, Object.fromEntries(list.map((f) => [f.name, v['f_' + f.name]]))) }),
  });
};

// ---- audio ---------------------------------------------------------------------------------

export const AUDIO: Opt[] = [['ich9-intel-hda', 'Intel HD Audio (ICH9)'], ['intel-hda', 'Intel HD Audio (ICH6)'], ['AC97', 'AC97 (Windows XP and older)']];
export function audioFields(raw?: string, show?: Field['show']): Field[] {
  const p = parse(raw), dev = prop(p, 'device') || 'ich9-intel-hda';
  return [
    { k: 'audio', label: 'Sound card', type: 'select', def: dev, options: keep(AUDIO, dev), show },
    { k: 'sound', label: 'Sound goes to', type: 'select', def: prop(p, 'driver') || 'spice', options: [['spice', 'the SPICE viewer'], ['none', 'nowhere (only for software that needs a card)']], show },
  ];
}
export const audioNote = (cfg: any, v: Vals) => (v.sound === 'spice' && !hasSpice(cfg.vga) ? 'This VM\'s display doesn\'t use SPICE, so it won\'t start with this. Set the display to SPICE or VirtIO-GPU under Firmware and display, or send the sound nowhere.' : undefined);
export const editAudio = (g: G, cfg: any) => openForm({
  title: `Audio device of ${who(g)}`, ok: 'Save', warn: (v) => audioNote(cfg, v),
  fields: audioFields(cfg.audio0),
  submit: (v) => saveOne(g, cfg, 'audio0', buildAudio(cfg.audio0, v)),
});

// ---- random number generator -----------------------------------------------------------------

export function rngFields(raw?: string, show?: Field['show']): Field[] {
  const now = readRng(raw);
  return [
    { k: 'source', label: 'Random numbers from', type: 'select', wide: true, def: now.source, options: keep([['/dev/urandom', 'the node (/dev/urandom, recommended)'], ['/dev/random', 'the node, waiting for real randomness (/dev/random)'], ['/dev/hwrng', 'a hardware generator in the node (/dev/hwrng)']], now.source), show },
    { k: 'max', label: 'Limit', unit: 'bytes per period', def: now.max, placeholder: 'no limit', check: num(1), show },
    { k: 'period', label: 'Period', unit: 'ms', def: now.period, placeholder: '1000', check: num(1), show },
  ];
}
export const rngNote = (v: Vals) => (v.source === '/dev/hwrng' ? `The VM starts only on nodes that have a hardware generator.${isRoot() ? '' : ' Using it needs the Mapping.Use permission on /mapping/hwrng.'}`
  : v.max === '' ? 'Without a limit, the VM can keep the node busy making random numbers.' : undefined);
export const editRng = (g: G, cfg: any) => openForm({
  title: `Random number generator of ${who(g)}`, ok: 'Save', warn: rngNote,
  fields: rngFields(cfg.rng0),
  submit: (v) => saveOne(g, cfg, 'rng0', buildRng(cfg.rng0, v)),
});

// ---- shared folders ----------------------------------------------------------------------------

type DirMap = { id: string; map?: string[]; checks?: { severity?: string; message?: string }[] };
/** Folders of the node a VM can use. They are named under Datacenter, Resource mappings; `key` is the share being edited. */
export function shareForm(node: string, cfg: any, key = '', show: (v: Vals) => boolean = () => true): { fields: Field[]; warn: (v: Vals) => string | undefined } {
  const raw = cfg[key], p = parse(raw), cur = shareName(raw), windows = /^w/.test(cfg.ostype ?? '');
  const used = Object.entries(cfg).filter(([k]) => /^virtiofs\d+$/.test(k) && k !== key).map(([, v]) => shareName(v));
  let maps: DirMap[] | undefined;
  const list = once(async (): Promise<Opt[]> => {
    const path = (m: DirMap) => prop((m.map ?? []).map(parse).find((x) => prop(x, 'node') === node) ?? [], 'path');
    maps = ((await opt<DirMap[]>(`/cluster/mapping/dir?check-node=${encodeURIComponent(node)}`)) ?? []).filter(path);
    return maps.map((m): Opt => [m.id, `${m.id} (${path(m)})`]);
  });
  return {
    warn: (v) => {
      if (!show(v)) return undefined;
      const bad = maps?.find((m) => m.id === v.folder)?.checks?.find((c) => c.severity === 'error');
      if (bad) return `${node} can't share this folder: ${bad.message}`;
      if (maps && !maps.length && !cur) return `No folder of ${node} is set up for sharing yet. Add one under Datacenter, Resource mappings, with the type "Host folder".`;
      if (readHotplug(cfg.hotplug).includes('memory')) return 'Changing memory while the VM runs makes shared folders hang. Turn that off under Options, Advanced options.';
      return 'With a shared folder, the VM can\'t move to another node while running, hibernate, or have snapshots that include memory.';
    },
    fields: [
      { k: 'folder', label: 'Folder', type: 'select', wide: true, req: true, def: cur, options: async () => { const o = await list(); return cur ? keep(o, cur, `${cur} (not found on this node)`) : o; }, show,
        help: windows ? 'Windows needs the VirtIO drivers and WinFsp to show it' : 'In Linux: mount -t virtiofs NAME /mnt/NAME, with the name from this list',
        check: (x) => (used.includes(x) ? 'This VM already has that folder.' : undefined) },
      { k: 'cache', label: 'Cache', type: 'select', def: prop(p, 'cache') || 'auto', options: [['auto', 'automatic'], ['always', 'always (only if nothing else changes the files)'], ['metadata', 'names and sizes only'], ['never', 'never']], show, more: true },
      { k: 'acl', label: 'POSIX access lists (ACLs)', type: 'check', def: on(flag(p, 'expose-acl')), help: windows ? 'Must stay off for Windows, or the folder doesn\'t show up' : 'Includes extended attributes', show, more: true },
      { k: 'xattr', label: 'Extended attributes', type: 'check', def: on(flag(p, 'expose-xattr')), show: (v) => show(v) && !v.acl, more: true },
      { k: 'directio', label: 'Let programs skip the cache (direct I/O)', type: 'check', def: on(flag(p, 'direct-io')), help: 'Slower; for programs with their own cache', show, more: true },
    ],
  };
}
/** The dialog shows no message next to a checkbox, so this one is refused when saving. */
export const shareCheck = (cfg: any, v: Vals) => { if (v.acl && /^w/.test(cfg.ostype ?? '')) throw new Error('Turn off access lists (ACLs): Windows can\'t show the folder with them.'); };
export const editShare = (g: G, cfg: any, key: string) => openForm({
  title: `Shared folder ${key} of ${who(g)}`, ok: 'Save', ...shareForm(g.node, cfg, key),
  submit: async (v) => { shareCheck(cfg, v); return saveOne(g, cfg, key, buildShare(cfg[key], v)); },
});
