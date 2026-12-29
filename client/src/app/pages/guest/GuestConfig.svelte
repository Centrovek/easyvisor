<script lang="ts">
  // The guest's configuration pages: Options (both kinds), Notes (VMs),
  // Resources and Network (containers), Hardware (VMs). They show the settings
  // as saved; the ones a running guest doesn't use yet are listed on top.
  import { FactsTile, ListTile, Page, TextTile, type Act, type Cell, type Extra } from '../../tiles';
  import { need, rootOnly } from '../../../lib/rights.svelte';
  import { kept } from '../../../lib/api';
  import { decimal } from '../../../lib/format';
  import { guestOf, base, kv, live, type Kind } from '../../../lib/guest.svelte';
  import { addDevice } from '../../../lib/creators';
  import { onStorage } from '../../storagecells';
  import { editNotes, resizeDisk, removeDevice } from '../../../lib/editors';
  import { editDisk, editCd, editVmNic, editCtNic, editDns, editMount } from '../../../lib/deviceforms';
  import { editGuestOptions, editVmAdvanced, editCtAdvanced, editSmbios, editSystem, hotplugText, machineOf, OSTYPES, DISPLAYS, SCSI } from '../../../lib/optionforms';
  import { agentOn, readStartup, readSmbios, readEnv, ciDrive } from '../../../lib/guestoptions';
  import { editUsb, editPci, editDev, targetName } from '../../../lib/passthrough';
  import { editResources, editCpuFlags, editAudio, editRng, editShare, AUDIO } from '../../../lib/hardwareforms';
  import { cpuType, readFlags, readRng, shareName } from '../../../lib/hardware';
  import { moveButtons } from '../../../lib/move';
  import { ways } from '../../../lib/moverules';
  import { vmNic, parse, prop } from '../../../lib/devices';
  import { appOf, iconSrcs } from '../../../lib/scripts';
  import { notesOf, picturesOf, srcsOf } from '../../../lib/guestpicture';
  import { pickPicture, pictureWords, saidOf } from '../../../lib/guestpicture.svelte';
  import { pendingChanges, type Pending } from '../../../lib/pending';
  import PendingChanges from './PendingChanges.svelte';
  import BootOrder from './BootOrder.svelte';
  import CloudInit from './CloudInit.svelte';

  let { kind, vmid, page }: { kind: Kind; vmid: string; page: 'opts' | 'notes' | 'res' | 'net' | 'hw' } = $props();
  const g = $derived(guestOf(kind, vmid));
  const TITLE = { opts: 'Options', notes: 'Notes', res: 'Resources', net: 'Network', hw: 'Hardware' };

  const no = (p: string) => need(p, `/vms/${vmid}`);
  const disk = $derived(no('VM.Config.Disk')), net = $derived(no('VM.Config.Network')), hwt = $derived(no('VM.Config.HWType'));

  let cfg = $state<any>(null);
  let ifs = $state<any[]>([]);
  let waiting = $state<Pending[]>([]);
  let ciChanged = $state<string[]>([]);
  async function load() {
    const gg = guestOf(kind, vmid);
    if (!gg) return;
    const B = base(kind, gg);
    const [c, i, w] = await Promise.all([kept(B + '/config'), kind === 'ct' && page === 'net' ? kept<any[]>(B + '/interfaces') : Promise.resolve(null), kept<any[]>(B + '/pending')]);
    cfg = c; ifs = i ?? []; waiting = pendingChanges(w);
    const ci = page === 'hw' && ciDrive(c) ? await kept<any[]>(B + '/cloudinit') : null;
    ciChanged = (ci ?? []).filter((x) => x.pending !== undefined || x.delete).map((x) => x.key);
  }
  $effect(() => live(load));

  // as text, so that reading the settings again doesn't draw the notes again
  const app = $derived(JSON.stringify(page === 'notes' && cfg ? appOf(kind === 'vm' ? 'qemu' : 'lxc', cfg) : null));
  const look = $derived.by(() => { const a = JSON.parse(app); return { srcs: a ? iconSrcs(a.icon) : [], name: a?.name ?? '' }; });
  const cfgPath = $derived(g && base(kind, g) + '/config');
  const entries = (re: RegExp) => (cfg ? Object.entries(cfg).filter(([k]) => re.test(k)).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })) : []) as [string, string][];
  const startup = $derived.by(() => {
    const s = readStartup(cfg?.startup);
    return [s.order && `order ${s.order}`, s.up && `wait ${s.up} s after`, s.down && `${s.down} s to shut down`].filter(Boolean).map((x) => ', ' + x).join('');
  });
  const named = (list: [string, string][], k: string) => list.find(([x]) => x === k)?.[1] ?? k;
  const display = (raw: unknown) => { const p = parse(raw); return prop(p, '') || prop(p, 'type'); };
  // Proxmox stores configured memory in MiB; show it as entered (256 MB, 4 GB).
  const mem = (mb: number) => (mb >= 1024 ? `${decimal(mb / 1024)} GB` : `${mb} MB`);
  const diskKind = (k: string, v: string) => (/cloudinit/.test(v) ? 'Cloud-init' : /media=cdrom/.test(v) ? 'CD/DVD' : /^efidisk/.test(k) ? 'EFI disk' : /^tpmstate/.test(k) ? 'TPM' : 'Disk');
  const G = $derived(g ? { type: kind === 'vm' ? 'qemu' : 'lxc', node: g.node!, vmid: g.vmid!, name: g.name } : null);
  const moves = (k: string, v: string) => (G ? moveButtons(G, k, ways(kind, k, v)) : []);
  // The CPU settings few guests have, in words.
  const cpuExtras = $derived(cfg ? [+cfg.cpulimit > 0 && `limited to ${cfg.cpulimit} core${+cfg.cpulimit === 1 ? '' : 's'}`, cfg.cpuunits && `weight ${cfg.cpuunits}`, cfg.vcpus && `${cfg.vcpus} switched on`, cfg.affinity && `only on CPUs ${cfg.affinity}`].filter(Boolean).join(' · ') : '');
  const cpuFlags = $derived(Object.entries(readFlags(cfg?.cpu)).map(([f, s]) => s + f).join(' '));
  const isDisk = (k: string, v: string) => /^(scsi|virtio|sata|ide|mp|unused)\d+$/.test(k) && !/media=cdrom|cloudinit/.test(v);

  // the Hardware and Resources lists: one row per device, whatever its kind
  type Dev = { k: string; name: Cell; val: Cell; more?: Cell; acts?: Act };
  type Guest = NonNullable<typeof G>;
  const grow = (g: Guest, k: string, size: string): Extra => ['⤢', 'Grow disk', () => resizeDisk(g, k, size)];
  const rest = (v: string) => String(v).split(',').slice(1).join(' · ');
  const unused = (g: Guest): Dev[] => entries(/^unused\d+$/).map(([k, v]) => ({ k, name: { text: `Unused disk ${k.slice(6)}`, tone: 'warn' }, val: [onStorage(v), { small: '· not attached; still uses space' }], acts: { no: disk, extra: moves(k, v), del: () => removeDevice(g, k, v) } }));
  function resources(cfg: any, g: Guest): Dev[] {
    return [
      { k: 'cores', name: 'Cores', val: [cfg.cores ?? 'all of the node', cpuExtras && `· ${cpuExtras}`] },
      { k: 'memory', name: 'Memory', val: mem(+cfg.memory || 512) },
      { k: 'swap', name: 'Swap', val: mem(+cfg.swap || 0) },
      { k: 'rootfs', name: 'Root disk', val: [kv(cfg.rootfs).size && `${kv(cfg.rootfs).size} on`, onStorage(kv(cfg.rootfs)._)], acts: { no: disk, label: 'root disk', edit: () => editMount(g, cfg, 'rootfs'), extra: [grow(g, 'rootfs', kv(cfg.rootfs).size ?? '?'), ...moves('rootfs', cfg.rootfs)] } },
      ...entries(/^mp\d+$/).map(([k, v]): Dev => ({ k, name: `Mount ${k.slice(2)}`, val: [`${kv(v).mp} ·`, kv(v).size && `${kv(v).size} on`, onStorage(kv(v)._), kv(v).backup !== '1' && '· not backed up'], acts: { no: disk, edit: () => editMount(g, cfg, k), extra: [...(kv(v).size ? [grow(g, k, kv(v).size)] : []), ...moves(k, v)], del: () => removeDevice(g, k, v) } })),
      ...unused(g),
      ...entries(/^dev\d+$/).map(([k, v]): Dev => ({ k, name: `Device ${k.slice(3)}`, val: [kv(v).path ?? kv(v)._, kv(v)['deny-write'] === '1' && '· read-only'], acts: { no: rootOnly(), edit: () => editDev(g, cfg, k), del: () => removeDevice(g, k, kv(v).path ?? kv(v)._) } })),
    ];
  }
  function hardware(cfg: any, g: Guest): Dev[] {
    const n = (+cfg.cores || 1) * (+cfg.sockets || 1), rng = cfg.rng0 && readRng(cfg.rng0), sound = cfg.audio0 && named(AUDIO, kv(cfg.audio0).device);
    return [
      { k: 'cpu', name: 'Processors', val: [`${n} core${n > 1 ? 's' : ''} · type ${cpuType(cfg.cpu).replace(/^custom-/, '') || 'default'}`, cpuExtras && `· ${cpuExtras}`], more: [`${cfg.sockets ?? 1} socket${(cfg.sockets ?? 1) > 1 ? 's' : ''}`, cfg.numa && '· NUMA', cpuFlags && `· ${cpuFlags}`] },
      { k: 'memory', name: 'Memory', val: mem(+cfg.memory || 512), more: String(cfg.balloon) === '0' ? 'ballooning off' : 'ballooning on' },
      ...entries(/^(scsi|virtio|sata|ide|efidisk|tpmstate)\d+$/).map(([k, v]): Dev => {
        const d = kv(v), cd = /media=cdrom/.test(v);
        return { k, name: `${diskKind(k, v)} ${k}`, val: d.size ? [{ text: `${d.size} on` }, onStorage(d._)] : d._, more: Object.entries(d).filter(([x]) => !['_', 'size', 'media'].includes(x)).map(([x, y]) => (y === '1' ? x : `${x} ${y}`)).join(' · '),
          acts: /^(efidisk|tpmstate)/.test(k) ? { no: disk, extra: moves(k, v) } : { no: /cloudinit/.test(v) ? no('VM.Config.Cloudinit') || no('VM.Config.CDROM') : cd ? no('VM.Config.CDROM') : disk, edit: isDisk(k, v) ? () => editDisk(g, cfg, k) : cd && !/cloudinit/.test(v) ? () => editCd(g, cfg, k) : undefined, extra: isDisk(k, v) ? [grow(g, k, d.size ?? '?'), ...moves(k, v)] : [], del: () => removeDevice(g, k, v) } };
      }),
      ...entries(/^net\d+$/).map(([k, v]): Dev => { const x = kv(v), card = vmNic(v); return { k, name: `Network ${k}`, val: `${x.bridge}${x.tag ? ', VLAN ' + x.tag : ''}${x.link_down === '1' ? ' · disconnected' : ''}`, more: `${card.model} · ${card.mac} · firewall ${x.firewall === '1' ? 'on' : 'off'}`, acts: { no: net, edit: () => editVmNic(g, cfg, k), del: () => removeDevice(g, k, v) } }; }),
      ...entries(/^(usb|hostpci)\d+$/).map(([k, v]): Dev => ({ k, name: `${k.startsWith('usb') ? 'USB' : 'PCI'} ${k}`, val: targetName(v), more: rest(v), acts: { no: hwt, edit: () => (k.startsWith('usb') ? editUsb(g, cfg, k) : editPci(g, cfg, k)), del: () => removeDevice(g, k, v) } })),
      ...unused(g),
      ...entries(/^virtiofs\d+$/).map(([k, v]): Dev => ({ k, name: `Shared folder ${k}`, val: [shareName(v), !/^w/.test(cfg.ostype ?? '') && { small: 'In the VM:', mono: `mount -t virtiofs ${shareName(v)} /mnt/${shareName(v)}`, br: true }], more: rest(v), acts: { no: disk, edit: () => editShare(g, cfg, k), del: () => removeDevice(g, k, shareName(v)) } })),
      ...(sound ? [{ k: 'audio0', name: 'Audio', val: [`${sound} ·`, kv(cfg.audio0).driver === 'none' ? 'no sound output' : 'sound through SPICE'], acts: { no: hwt, label: 'audio device', edit: () => editAudio(g, cfg), del: () => removeDevice(g, 'audio0', sound) } }] : []),
      ...(rng ? [{ k: 'rng0', name: 'Random numbers', val: `from ${rng.source}`, more: rng.max ? `at most ${rng.max} bytes every ${rng.period || 1000} ms` : 'no limit', acts: { no: hwt, label: 'random number generator', edit: () => editRng(g, cfg), del: () => removeDevice(g, 'rng0', rng.source) } }] : []),
      ...entries(/^serial\d+$/).map(([k, v]): Dev => ({ k, name: `Serial port ${k.slice(6)}`, val: v === 'socket' ? 'text console' : v, acts: { no: hwt, del: () => removeDevice(g, k, v) } })),
      { k: 'vga', name: 'Display', val: named(DISPLAYS, display(cfg.vga)), more: prop(parse(cfg.vga), 'memory') && `${prop(parse(cfg.vga), 'memory')} MB` },
      { k: 'bios', name: 'BIOS', val: cfg.bios === 'ovmf' ? 'OVMF (UEFI)' : 'SeaBIOS' },
      { k: 'machine', name: 'Machine', val: machineOf(cfg.machine) || 'i440fx' },
      { k: 'scsihw', name: 'SCSI controller', val: named(SCSI, cfg.scsihw ?? 'lsi') },
    ];
  }
</script>

<Page title={TITLE[page]} guest={{ kind, vmid }} buttons={!cfg || !G ? [] : [
    page === 'opts' && { label: 'Advanced options', run: () => (kind === 'vm' ? editVmAdvanced(G, cfg) : editCtAdvanced(G, cfg)), no: no('VM.Config.Options|VM.Config.HWType|VM.Config.Disk|VM.Config.CPU') },
    page === 'opts' && { label: 'Edit options', run: () => editGuestOptions(G, cfg), no: no(kind === 'vm' ? 'VM.Config.Options' : 'VM.Config.Options|VM.Config.Network'), look: 'main' },
    page === 'hw' && { label: 'CPU flags', run: () => editCpuFlags(G, cfg), no: no('VM.Config.CPU') },
    page === 'hw' && { label: 'Firmware and display', run: () => editSystem(G, cfg), no: no('VM.Config.HWType|VM.Config.Options') },
    (page === 'hw' || page === 'res') && { label: 'Edit CPU and memory', run: () => editResources(G, cfg), no: no('VM.Config.CPU|VM.Config.Memory') },
    ['hw', 'res', 'net'].includes(page) && { label: '+ Add device', run: () => addDevice(G.type as 'qemu' | 'lxc', G.node, G.vmid, cfg), no: no(kind === 'vm' ? 'VM.Config.Disk|VM.Config.CDROM|VM.Config.Network|VM.Config.HWType' : 'VM.Config.Disk|VM.Config.Network'), look: 'main' }]}>
  {#if g}<PendingChanges {kind} {g} items={waiting} />{/if}
  {#if page === 'opts'}
    <FactsTile title="Options" what="this guest's settings" path={cfgPath} facts={cfg && [
      { label: 'Start at boot', help: kind === 'vm' ? 'Start this VM when its node starts' : 'Start this container when its node starts', val: [cfg.onboot ? 'yes' : 'no', startup] },
      { label: 'Protection', help: 'Blocks destroying it', val: cfg.protection ? { chip: 'on' } : 'off' },
      { label: 'Picture', help: 'On its card in lists of guests', val: { icon: srcsOf(picturesOf(kind === 'vm' ? 'qemu' : 'lxc', cfg, saidOf(vmid))), text: pictureWords(cfg) }, acts: { no: no('VM.Config.Options'), edit: () => G && pickPicture(G, cfg, load) } },
      ...(kind === 'vm' ? [
        { label: 'Guest agent', help: 'Lets Proxmox read the IP and shut down cleanly', val: agentOn(cfg.agent) ? 'on' : 'off' },
        { label: 'Name', val: cfg.name },
        { label: 'Operating system', val: named(OSTYPES, cfg.ostype ?? 'other') },
      ] : [{ label: 'Hostname', val: cfg.hostname }]),
    ]} />
    {#if cfg && G && kind === 'vm'}<BootOrder g={G} {cfg} />{/if}
    <FactsTile title="Advanced options" what="this guest's settings" path={cfgPath} adv facts={cfg && (kind === 'vm' ? [
      { label: 'Can change while running', val: hotplugText(cfg.hotplug) },
      { label: 'KVM hardware virtualization', val: cfg.kvm === 0 ? 'no' : undefined, def: 'yes' },
      { label: 'ACPI', val: cfg.acpi === 0 ? 'off' : undefined, def: 'on' },
      { label: 'Exact mouse pointer in the console', val: cfg.tablet === 0 ? 'off' : undefined, def: 'on' },
      { label: 'Stay paused at start', val: cfg.freeze ? 'yes' : undefined, def: 'no' },
      { label: 'Hardware clock', val: [cfg.localtime === undefined ? 'default for its OS' : cfg.localtime ? 'local time' : 'UTC', cfg.startdate && cfg.startdate !== 'now' && `, starts at ${cfg.startdate}`] },
      { label: 'Save memory on', val: cfg.vmstatestorage, def: 'automatic' },
      cfg.spice_enhancements && { label: 'SPICE', val: cfg.spice_enhancements },
      (cfg['amd-sev'] || cfg['intel-tdx']) && { label: 'Memory encryption', val: cfg['amd-sev'] ? 'AMD ' + cfg['amd-sev'] : 'Intel ' + cfg['intel-tdx'] },
      { label: 'Hardware identity', help: 'UUID, maker and serial number (SMBIOS)', val: { mono: readSmbios(cfg.smbios1).uuid || 'none' }, acts: { no: hwt, edit: () => G && editSmbios(G, cfg) } },
    ] : [
      { label: 'Operating system', val: cfg.ostype },
      { label: 'Features', val: String(cfg.features || '').replace(/=1/g, '').replace(/,/g, ', '), def: 'none' },
      { label: 'Console mode', val: cfg.cmode, def: 'tty' },
      { label: 'Login terminals', val: cfg.tty, def: '2' },
      { label: 'Boot console (/dev/console)', val: cfg.console === 0 ? 'no' : undefined, def: 'yes' },
      { label: 'Architecture', val: cfg.arch ?? 'amd64' },
      { label: 'Unprivileged', val: cfg.unprivileged ? 'yes' : 'no' },
      cfg.entrypoint && { label: 'Start command', val: { mono: cfg.entrypoint } },
      cfg.env && { label: 'Environment variables', val: readEnv(cfg.env).split('\n').map((x) => ({ mono: x, br: true })) },
    ])} />
  {:else if page === 'notes'}
    <TextTile title="Notes" text={cfg && notesOf(cfg.description)} {look} onEdit={() => G && editNotes(G, cfg)} no={no('VM.Config.Options')} />
  {:else if page === 'net'}
    <ListTile title="Interfaces" what="this guest's settings" path={cfgPath} rows={!cfg ? null : entries(/^net\d+$/)} key={([k]) => k} sort="given" cols={[
      { label: 'Interface', get: ([k, v]) => kv(v).name ?? k },
      { label: 'Bridge', get: ([, v]) => `${kv(v).bridge}${kv(v).tag ? ' · VLAN ' + kv(v).tag : ''}${kv(v).link_down === '1' ? ' · disconnected' : ''}` },
      { label: 'Address', get: ([, v]) => { const n = kv(v); return [n.ip && n.ip + (n.gw ? ' via ' + n.gw : ''), n.ip6 && { br: !!n.ip, text: (n.ip6 === 'auto' ? 'IPv6 automatic' : n.ip6 === 'dhcp' ? 'IPv6 dhcp' : n.ip6) + (n.gw6 ? ' via ' + n.gw6 : '') }]; } },
      { label: 'Live address', get: ([, v]) => ifs.find((i) => i.name === kv(v).name)?.inet, card: 'body' },
      { label: 'MAC', get: ([, v]) => kv(v).hwaddr, mono: true, adv: true },
      { label: 'Firewall', get: ([, v]) => (kv(v).firewall === '1' ? 'on' : 'off'), adv: true },
    ]} acts={([k, v]) => G && { no: net, label: k, edit: () => editCtNic(G, cfg, k), del: () => removeDevice(G, k, v) }} empty={{ title: 'No network' }} />
    <FactsTile title="DNS" what="this guest's settings" path={cfgPath} facts={cfg && [{ label: 'Server', val: cfg.nameserver, def: 'from the node' }, { label: 'Search domain', val: cfg.searchdomain, def: 'from the node' }]} onEdit={() => G && editDns(G, cfg)} no={net} />
  {:else}
    <ListTile title={page === 'hw' ? 'Devices' : 'Resources and mounts'} what="this guest's settings" path={cfgPath} rows={cfg && G ? (page === 'hw' ? hardware(cfg, G) : resources(cfg, G)) : null} key={(r) => r.k} sort="given" pick={false} min={Infinity} cols={[
      { label: 'Device', get: (r) => r.name, search: true },
      { label: 'Setting', get: (r) => r.val, search: true },
      page === 'hw' && { label: 'More', get: (r) => r.more, mute: true, adv: true },
    ]} acts={(r) => r.acts && { label: r.k, ...r.acts }} off={(r) => r.k.startsWith('unused')} />
    {#if cfg && G && page === 'hw' && ciDrive(cfg)}<CloudInit g={G} {cfg} running={g?.status === 'running'} changed={ciChanged} />{/if}
  {/if}
</Page>
