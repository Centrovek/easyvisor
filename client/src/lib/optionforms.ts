// The forms behind a guest's Options page and a VM's firmware, display and
// Cloud-Init settings. What they write is built in guestoptions.ts, and only
// what changed is sent.
import { inText } from './format';
import { opt, write, currentTicket, ticketUser } from './api';
import { putCfg, num, type G } from './editors';
import { openForm, type Field, type Opt, type Vals } from './form.svelte';
import { parse, print, prop, flag, set, ipCheck } from './devices';
import { changes, readStartup, buildStartup, agentOn, buildAgent, readHotplug, buildHotplug, HOTPLUG, buildSpice, SMBIOS, readSmbios, buildSmbios, readFeatures, buildFeatures, readEnv, buildEnv, envCheck, readKeys, buildKeys, keysCheck, readIp, buildIp } from './guestoptions';

export const on = (b: unknown) => (b ? '1' : '');
const bit = (v: string | undefined) => (v ? '1' : '0');
const who = (g: G) => g.name ?? String(g.vmid);
/** Keep the saved value in a list that lacks it, so opening the form never changes it. */
export const keep = (o: Opt[], cur: string, name = cur): Opt[] => (o.some(([x]) => x === cur) ? o : [[cur, name], ...o]);
/** Load a list once per form: options are asked for again on every keystroke. */
export const once = <T,>(f: () => Promise<T>) => { let p: Promise<T> | undefined; return () => (p ??= f()); };
export const isRoot = () => ticketUser(currentTicket() ?? '') === 'root@pam';

const save = async (g: G, cfg: any, want: Record<string, string | undefined>, defaults?: Record<string, string>) => {
  const p = changes(cfg, want, defaults);
  return Object.keys(p).length ? putCfg(g, p) : undefined;
};

export const OSTYPES: Opt[] = [['l26', 'Linux'], ['l24', 'Linux 2.4'], ['win11', 'Windows 11, Server 2022 and 2025'], ['win10', 'Windows 10, Server 2016 and 2019'], ['win8', 'Windows 8, Server 2012'], ['win7', 'Windows 7, Server 2008 R2'], ['w2k8', 'Windows Vista, Server 2008'], ['wxp', 'Windows XP, Server 2003'], ['w2k', 'Windows 2000'], ['solaris', 'Solaris'], ['other', 'Other']];

// ---- options ----------------------------------------------------------------------

export const editGuestOptions = (g: G, cfg: any) => {
  const ct = g.type === 'lxc';
  const st = readStartup(cfg.startup);
  const agent = parse(cfg.agent);
  openForm({
    title: `Options of ${who(g)}`, ok: 'Save',
    fields: [
      { k: 'name', label: 'Name', def: (ct ? cfg.hostname : cfg.name) ?? '', req: true, check: (x) => (/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(x) ? undefined : 'Letters, digits, - and . only.') },
      { k: 'tags', label: 'Tags', def: String(cfg.tags ?? '').replace(/;/g, ', '), help: 'Comma-separated' },
      ...(ct ? [] : [{ k: 'ostype', label: 'Operating system', type: 'select' as const, wide: true, def: cfg.ostype ?? 'other', options: keep(OSTYPES, cfg.ostype ?? 'other') }]),
      { k: 'onboot', label: 'Start at boot', type: 'check', def: on(cfg.onboot) },
      { k: 'order', label: 'Start order', def: st.order, check: num(0), help: 'Lower starts first and shuts down last' },
      { k: 'up', label: 'Wait after starting', unit: 's', def: st.up, check: num(0) },
      { k: 'down', label: 'Time to shut down', unit: 's', def: st.down, placeholder: ct ? '60' : '180', check: num(0), help: 'Then it is stopped by force' },
      { k: 'protection', label: 'Protection (blocks destroying it or its disks)', type: 'check', def: on(cfg.protection) },
      ...(ct ? [] : [
        { k: 'agent', label: 'QEMU guest agent', type: 'check' as const, def: on(agentOn(cfg.agent)), help: 'Must also be installed in the VM' },
        { k: 'fstrim', label: 'Free unused space after a disk move or migration', type: 'check' as const, def: on(flag(agent, 'fstrim_cloned_disks')), show: (v: Vals) => !!v.agent, more: true },
        { k: 'freezefs', label: 'Pause disk writes during backups, for consistent copies', type: 'check' as const, def: on(flag(agent, 'freeze-fs', true)), show: (v: Vals) => !!v.agent, more: true },
        { k: 'agenttype', label: 'Agent connection', type: 'select' as const, def: prop(agent, 'type'), options: keep([['', 'default (VirtIO)'], ['virtio', 'VirtIO'], ['isa', 'ISA serial port']], prop(agent, 'type')), show: (v: Vals) => !!v.agent, more: true },
      ]),
    ],
    submit: (v) => save(g, cfg, {
      [ct ? 'hostname' : 'name']: v.name, tags: v.tags.split(/[,;\s]+/).filter(Boolean).join(';'),
      ostype: ct ? undefined : v.ostype, onboot: bit(v.onboot), protection: bit(v.protection),
      startup: ['order', 'up', 'down'].every((k) => (v[k] ?? '') === st[k as keyof typeof st]) ? undefined : buildStartup(v),
      agent: ct ? undefined : buildAgent(cfg.agent, v),
    }, { onboot: '0', protection: '0', ostype: 'other' }),
  });
};

const HOTNAMES: Record<string, string> = { disk: 'Disks', network: 'Network cards', usb: 'USB devices', memory: 'Memory', cpu: 'CPU cores', cloudinit: 'Cloud-Init settings' };
export const hotplugText = (raw: unknown) => readHotplug(raw).map((k) => inText(HOTNAMES[k] ?? k)).join(', ') || 'nothing';

/** The low-level options of a VM, which few people need. */
export const editVmAdvanced = (g: G, cfg: any) => {
  const hot = readHotplug(cfg.hotplug), spice = parse(cfg.spice_enhancements), sev = parse(cfg['amd-sev']), tdx = parse(cfg['intel-tdx']);
  const sevType = prop(sev, 'type') || prop(sev, ''), tdxType = prop(tdx, 'type') || prop(tdx, '');
  const clock = cfg.localtime === undefined ? '' : cfg.localtime ? '1' : '0';
  const stores = once(async () => ((await opt<any[]>(`/nodes/${g.node}/storage?content=images&enabled=1`)) ?? []).map((s): Opt => [s.storage, s.storage]));
  const typed = (raw: ReturnType<typeof parse>, was: string, now: string) => (now === was ? undefined : now ? print([['type', now], ...raw.filter(([k]) => k && k !== 'type')]) : '');
  openForm({
    title: `Advanced options of ${who(g)}`, ok: 'Save',
    warn: (v) => (v.kvm === '' && cfg.kvm !== 0 ? 'Without hardware virtualization the VM runs many times slower.'
      : v.freeze && !cfg.freeze ? 'The VM will wait at every start until someone resumes it.'
        : (v.h_memory && !hot.includes('memory')) || (v.h_cpu && !hot.includes('cpu')) ? (v.numa ? undefined : 'Adding memory or cores while the VM runs also needs NUMA, below.') : undefined),
    fields: [
      ...HOTPLUG.map((k): Field => ({ k: 'h_' + k, label: `Change while running: ${HOTNAMES[k].replace(/^[A-Z](?=[a-z])/, (c) => (k === 'cloudinit' ? c : inText(c)))}`, type: 'check', def: on(hot.includes(k)) })),
      { k: 'numa', label: 'NUMA', type: 'check', def: on(cfg.numa), help: 'Shows the VM which memory is near which CPU; needed to add memory or cores while it runs' },
      { k: 'tablet', label: 'Exact mouse pointer in the console', type: 'check', def: on(cfg.tablet !== 0), help: 'A virtual USB tablet; turning it off saves a little CPU' },
      { k: 'acpi', label: 'ACPI', type: 'check', def: on(cfg.acpi !== 0), help: 'Lets the VM react to a shutdown' },
      { k: 'kvm', label: 'KVM hardware virtualization', type: 'check', def: on(cfg.kvm !== 0) },
      { k: 'freeze', label: 'Stay paused at start', type: 'check', def: on(cfg.freeze) },
      { k: 'localtime', label: 'Hardware clock', type: 'select', def: clock, options: [['', 'default for its OS'], ['1', 'local time'], ['0', 'UTC']] },
      { k: 'startdate', label: 'Clock starts at', def: cfg.startdate ?? '', placeholder: 'now', help: 'Like 2026-01-31 or 2026-01-31T12:00:00', check: (x) => (/^(now|\d{4}-\d{1,2}-\d{1,2}(T\d{1,2}:\d{1,2}:\d{1,2})?)$/.test(x) ? undefined : 'now, or a date like 2026-01-31.') },
      { k: 'vmstate', label: 'Save memory on', type: 'select', def: cfg.vmstatestorage ?? '', options: async () => keep([['', 'automatic'], ...(await stores())], cfg.vmstatestorage ?? ''), help: 'For snapshots with memory, and hibernating' },
      { k: 'video', label: 'SPICE video streaming', type: 'select', def: prop(spice, 'videostreaming') || 'off', options: [['off', 'off'], ['all', 'all'], ['filter', 'only likely videos']], more: true },
      { k: 'folders', label: 'SPICE folder sharing', type: 'check', def: on(flag(spice, 'foldersharing')), more: true },
      { k: 'sev', label: 'AMD memory encryption', type: 'select', def: sevType, options: keep([['', 'off'], ['std', 'SEV'], ['es', 'SEV-ES (experimental)'], ['snp', 'SEV-SNP (experimental)']], sevType), help: 'Needs a supporting CPU and UEFI', more: true },
      { k: 'tdx', label: 'Intel memory encryption', type: 'select', def: tdxType, options: keep([['', 'off'], ['tdx', 'TDX']], tdxType), help: 'Needs a supporting CPU and UEFI', more: true },
    ],
    submit: (v) => {
      if (v.sev && v.tdx) throw new Error('Pick AMD or Intel memory encryption, not both.');
      const extra = hot.filter((k) => !HOTPLUG.includes(k));
      return save(g, cfg, {
        hotplug: buildHotplug(cfg.hotplug, [...HOTPLUG.filter((k) => v['h_' + k]), ...extra]),
        numa: bit(v.numa), tablet: bit(v.tablet), acpi: bit(v.acpi), kvm: bit(v.kvm), freeze: bit(v.freeze), localtime: v.localtime, startdate: v.startdate,
        vmstatestorage: v.vmstate, spice_enhancements: buildSpice(cfg.spice_enhancements, v), 'amd-sev': typed(sev, sevType, v.sev), 'intel-tdx': typed(tdx, tdxType, v.tdx),
      }, { numa: '0', tablet: '1', acpi: '1', kvm: '1', freeze: '0', startdate: 'now' });
    },
  });
};

export const editSmbios = (g: G, cfg: any) => {
  const now = readSmbios(cfg.smbios1);
  openForm({
    title: `Hardware identity of ${who(g)}`, ok: 'Save',
    intro: 'What the VM reads as its maker, model and serial number (SMBIOS). Some licences are tied to these or to the UUID.',
    warn: (v) => (now.uuid && v.uuid !== now.uuid ? 'With another UUID, Windows may ask to be activated again.' : undefined),
    fields: [
      { k: 'uuid', label: 'UUID', wide: true, def: now.uuid, check: (x) => (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x) ? undefined : 'Like 123e4567-e89b-12d3-a456-426614174000.') },
      ...SMBIOS.map((k): Field => ({ k, label: k === 'sku' ? 'SKU' : k[0].toUpperCase() + k.slice(1), def: now[k] })),
    ],
    submit: (v) => save(g, cfg, { smbios1: buildSmbios(cfg.smbios1, v) }),
  });
};

/** A container's features, console and start command. */
export const editCtAdvanced = (g: G, cfg: any) => {
  const f = readFeatures(cfg.features), unpriv = !!cfg.unprivileged;
  const env = readEnv(cfg.env);
  openForm({
    title: `Advanced options of ${who(g)}`, ok: 'Save',
    intro: isRoot() ? undefined : 'Only root@pam can change the features other than nesting.',
    fields: [
      { k: 'nesting', label: 'Nesting', type: 'check', def: on(f.nesting), help: 'Needed for Docker, and by recent systemd versions' },
      // Proxmox takes keyctl only for unprivileged containers, and mounts only for privileged ones.
      ...(unpriv || f.keyctl ? [{ k: 'keyctl', label: 'Kernel key store (keyctl)', type: 'check' as const, def: on(f.keyctl), help: 'Needed for Docker in an unprivileged container' }] : []),
      { k: 'fuse', label: 'FUSE filesystems', type: 'check', def: on(f.fuse), help: 'Can make backups and snapshots of the running container hang' },
      { k: 'mknod', label: 'Create device files', type: 'check', def: on(f.mknod), help: 'Experimental', more: true },
      ...(!unpriv || f.nfs ? [{ k: 'nfs', label: 'Mount NFS shares', type: 'check' as const, def: on(f.nfs) }] : []),
      ...(!unpriv || f.cifs ? [{ k: 'cifs', label: 'Mount SMB (Windows) shares', type: 'check' as const, def: on(f.cifs) }] : []),
      { k: 'cmode', label: 'Console shows', type: 'select', def: cfg.cmode ?? 'tty', options: [['tty', 'a login prompt (tty)'], ['console', 'the boot console (/dev/console)'], ['shell', 'a shell, without signing in']] },
      { k: 'tty', label: 'Login terminals', def: String(cfg.tty ?? 2), check: num(0, 6) },
      { k: 'console', label: 'Give it a boot console (/dev/console)', type: 'check', def: on(cfg.console !== 0) },
      { k: 'entrypoint', label: 'Start command', wide: true, def: cfg.entrypoint ?? '', placeholder: '/sbin/init', help: 'For containers made from an OCI image', more: true },
      { k: 'env', label: 'Environment variables', type: 'textarea', def: env, placeholder: 'NAME=value, one per line', check: envCheck, more: true },
    ],
    submit: (v) => save(g, cfg, {
      features: buildFeatures(cfg.features, v), cmode: v.cmode, tty: v.tty, console: bit(v.console), entrypoint: v.entrypoint,
      env: v.env === env ? undefined : buildEnv(v.env),
    }, { cmode: 'tty', tty: '2', console: '1' }),
  });
};

// ---- firmware, machine and display ---------------------------------------------------

export const DISPLAYS: Opt[] = [['', 'default'], ['std', 'Standard VGA'], ['virtio', 'VirtIO-GPU'], ['virtio-gl', 'VirtIO-GPU with 3D (VirGL)'], ['qxl', 'SPICE (qxl)'], ['qxl2', 'SPICE, two screens'], ['qxl3', 'SPICE, three screens'], ['qxl4', 'SPICE, four screens'], ['vmware', 'VMware compatible'], ['serial0', 'Serial port 0 (text)'], ['serial1', 'Serial port 1 (text)'], ['serial2', 'Serial port 2 (text)'], ['serial3', 'Serial port 3 (text)'], ['cirrus', 'Cirrus (very old systems)'], ['none', 'none']];
export const SCSI: Opt[] = [['virtio-scsi-single', 'VirtIO SCSI single'], ['virtio-scsi-pci', 'VirtIO SCSI'], ['lsi', 'LSI 53C895A'], ['lsi53c810', 'LSI 53C810'], ['megasas', 'MegaRAID SAS'], ['pvscsi', 'VMware PVSCSI']];
export const machineOf = (raw: unknown) => { const p = parse(raw); return prop(p, '') || prop(p, 'type'); };

export const editSystem = (g: G, cfg: any) => {
  const m = parse(cfg.machine), machine = machineOf(cfg.machine);
  const vga = parse(cfg.vga), display = prop(vga, '') || prop(vga, 'type');
  const machines = once(async () => ((await opt<any[]>(`/nodes/${g.node}/capabilities/qemu/machines`)) ?? []).map((x): Opt => [x.id, x.id]));
  const withPart = (p: ReturnType<typeof parse>, v: string) => [...(v ? [['', v] as [string, string]] : []), ...p.filter(([k]) => k && k !== 'type')];
  openForm({
    title: `Firmware and display of ${who(g)}`, ok: 'Save',
    warn: (v) => ((v.bios ?? '') !== (cfg.bios ?? 'seabios') ? 'An installed system usually starts with only one kind of firmware. If it doesn\'t start after this, change it back.'
      : v.machine !== machine ? 'Another machine type renames devices inside the VM: check its network settings afterwards.'
        : v.scsihw !== (cfg.scsihw ?? 'lsi') ? 'Without a driver for the new controller, the VM won\'t find its SCSI disks.'
          : v.bios === 'ovmf' && !cfg.efidisk0 ? 'Add an EFI disk too (+ Add device), or the VM forgets its UEFI settings when it stops.' : undefined),
    fields: [
      { k: 'bios', label: 'Firmware', type: 'select', def: cfg.bios ?? 'seabios', options: [['seabios', 'BIOS (SeaBIOS)'], ['ovmf', 'UEFI (OVMF)']] },
      { k: 'machine', label: 'Machine', type: 'select', def: machine, help: 'PCI Express passthrough needs q35', options: async () => keep([['', 'i440fx, latest'], ['q35', 'q35, latest'], ...(await machines())], machine) },
      { k: 'display', label: 'Display', type: 'select', def: display, options: keep(DISPLAYS, display),
        check: (x) => (/^serial\d$/.test(x) && !cfg[x] ? `Add serial port ${x.slice(6)} first (+ Add device).` : undefined) },
      { k: 'vgamem', label: 'Display memory', unit: 'MB', def: prop(vga, 'memory'), placeholder: 'default', check: num(4, 512), show: (v) => !/^(serial\d|none)$/.test(v.display ?? '') },
      { k: 'scsihw', label: 'SCSI controller', type: 'select', def: cfg.scsihw ?? 'lsi', options: keep(SCSI, cfg.scsihw ?? 'lsi') },
    ],
    submit: (v) => save(g, cfg, {
      bios: v.bios, scsihw: v.scsihw,
      machine: v.machine === machine ? undefined : print(withPart(m, v.machine)),
      vga: v.display === display && (v.vgamem ?? '') === prop(vga, 'memory') ? undefined : print(withPart(set(vga, 'memory', v.vgamem), v.display)),
    }, { bios: 'seabios', scsihw: 'lsi' }),
  });
};

// ---- Cloud-Init ----------------------------------------------------------------------

export const editCloudInit = (g: G, cfg: any) => {
  const keys = readKeys(cfg.sshkeys);
  openForm({
    title: `Cloud-Init of ${who(g)}`, ok: 'Save',
    intro: cfg.cicustom ? 'This VM also has its own Cloud-Init files. Where those are set, they replace what you enter here.' : undefined,
    fields: [
      { k: 'ciuser', label: 'User', def: cfg.ciuser ?? '', placeholder: 'the image\'s own user' },
      { k: 'cipassword', label: 'Password', type: 'password', placeholder: cfg.cipassword ? 'unchanged' : 'none', help: 'An SSH key is safer' },
      ...(cfg.cipassword ? [{ k: 'nopw', label: 'Remove the password', type: 'check' as const }] : []),
      { k: 'sshkeys', label: 'SSH public keys', type: 'textarea', def: keys, placeholder: 'One per line', check: keysCheck },
      { k: 'nameserver', label: 'DNS servers', def: cfg.nameserver ?? '', placeholder: 'from the node', check: ipCheck.list },
      { k: 'searchdomain', label: 'Search domain', def: cfg.searchdomain ?? '', placeholder: 'from the node' },
      { k: 'ciupgrade', label: 'Install updates at the first start', type: 'check', def: on(cfg.ciupgrade !== 0) },
      { k: 'citype', label: 'Format', type: 'select', def: cfg.citype ?? '', more: true, options: [['', 'default for its OS'], ['nocloud', 'NoCloud (Linux)'], ['configdrive2', 'ConfigDrive (Windows)'], ['opennebula', 'OpenNebula']] },
    ],
    submit: (v) => {
      if (v.nopw && v.cipassword) throw new Error('Enter a new password or remove it, not both.');
      return save(g, cfg, {
        ciuser: v.ciuser.trim(), cipassword: v.nopw ? '' : v.cipassword || undefined,
        sshkeys: v.sshkeys.trim() === keys ? undefined : buildKeys(v.sshkeys),
        nameserver: v.nameserver.split(/[\s,;]+/).filter(Boolean).join(' '), searchdomain: v.searchdomain.trim(), ciupgrade: bit(v.ciupgrade), citype: v.citype,
      }, { ciupgrade: '1' });
    },
  });
};

export const editCiAddress = (g: G, cfg: any, net: string) => {
  const key = 'ipconfig' + net.slice(3), now = readIp(cfg[key]);
  openForm({
    title: `Address of ${net} in ${who(g)}`, ok: 'Save',
    fields: [
      { k: 'mode4', label: 'IPv4', type: 'select', def: now.mode4, options: [['dhcp', 'automatic (DHCP)'], ['static', 'fixed address'], ['none', 'none']] },
      { k: 'mode6', label: 'IPv6', type: 'select', def: now.mode6, options: [['none', 'none'], ['auto', 'automatic (SLAAC)'], ['dhcp', 'automatic (DHCPv6)'], ['static', 'fixed address']],
        check: (x, v) => (x === 'none' && v.mode4 === 'none' ? 'Without either, Proxmox uses DHCP on IPv4. Pick one.' : undefined) },
      { k: 'ip', label: 'IPv4 address', def: now.ip, req: true, placeholder: '192.0.2.10/24', show: (v) => v.mode4 === 'static', check: ipCheck.ip },
      { k: 'gw', label: 'IPv4 gateway', def: now.gw, show: (v) => v.mode4 === 'static', check: ipCheck.gw },
      { k: 'ip6', label: 'IPv6 address', def: now.ip6, req: true, placeholder: '2001:db8::10/64', show: (v) => v.mode6 === 'static', check: ipCheck.ip6 },
      { k: 'gw6', label: 'IPv6 gateway', def: now.gw6, show: (v) => v.mode6 === 'static', check: ipCheck.gw6 },
    ],
    submit: (v) => save(g, cfg, { [key]: buildIp(cfg[key], v) }),
  });
};

/** Write the Cloud-Init drive again, so it has the current settings. */
export const updateCiDrive = (g: G) => write('PUT', `/nodes/${g.node}/qemu/${g.vmid}/cloudinit`);
