import { describe, it, expect } from 'vitest';
import { changes, readStartup, buildStartup, agentOn, buildAgent, readHotplug, buildHotplug, buildSpice, readSmbios, buildSmbios, readFeatures, buildFeatures, readEnv, buildEnv, envCheck, bootable, readBoot, buildBoot, target, buildUsb, buildPci, buildDev, ciDrive, readKeys, buildKeys, keysCheck, keyNames, readIp, buildIp } from './guestoptions';

describe('sending only what changed', () => {
  const cfg = { name: 'web', onboot: 1, tags: 'a', digest: 'd1' };
  it('sends nothing for an untouched form', () => expect(changes(cfg, { name: 'web', onboot: '1', tags: 'a', kvm: '1', ciuser: '' }, { kvm: '1' })).toEqual({}));
  it('sets, clears and guards with the digest', () => expect(changes(cfg, { name: 'www', tags: '', kvm: '0' }, { kvm: '1' })).toEqual({ name: 'www', kvm: '0', delete: 'tags', digest: 'd1' }));
  it('skips what the form did not decide', () => expect(changes(cfg, { name: undefined })).toEqual({}));
});

describe('options', () => {
  it('start order keeps all three parts', () => {
    expect(readStartup('order=2,up=30,down=90')).toEqual({ order: '2', up: '30', down: '90' });
    expect(readStartup('2').order).toBe('2');
    expect(buildStartup({ order: '2', up: '', down: '90' })).toBe('order=2,down=90');
  });
  it('reads the agent both ways Proxmox stores it', () => {
    for (const x of ['1', 'enabled=1', '1,fstrim_cloned_disks=1']) expect(agentOn(x)).toBe(true);
    for (const x of ['0', 'enabled=0', undefined, 'type=isa']) expect(agentOn(x)).toBe(false);
  });
  it('edits the agent without losing its other settings', () => {
    expect(buildAgent('1', { agent: '1', freezefs: '1', agenttype: '' })).toBe('1');
    expect(buildAgent(undefined, { agent: '' })).toBe('');
    expect(buildAgent('1,type=isa', { agent: '' })).toBe('enabled=0,type=isa');
    expect(buildAgent(undefined, { agent: '1', freezefs: '', fstrim: '1', agenttype: '' })).toBe('enabled=1,fstrim_cloned_disks=1,freeze-fs=0');
  });
  it('hotplug', () => {
    expect(readHotplug(undefined)).toEqual(['disk', 'network', 'usb']);
    expect(readHotplug('0')).toEqual([]);
    expect(buildHotplug('usb,disk,network', ['disk', 'network', 'usb'])).toBe('usb,disk,network');
    expect(buildHotplug('0', ['disk', 'network', 'usb'])).toBe('');
    expect(buildHotplug(undefined, [])).toBe('0');
    expect(buildHotplug(undefined, ['disk', 'memory'])).toBe('disk,memory');
  });
  it('SPICE', () => {
    expect(buildSpice('videostreaming=off', { video: 'off', folders: '' })).toBe('videostreaming=off');
    expect(buildSpice(undefined, { video: 'all', folders: '1' })).toBe('foldersharing=1,videostreaming=all');
  });
  it('hardware identity goes through base64', () => {
    const raw = 'uuid=123e4567-e89b-12d3-a456-426614174000';
    const v = { ...readSmbios(raw), manufacturer: 'Müller, Inc' };
    const next = buildSmbios(raw, v);
    expect(next).toMatch(/^uuid=[^,]+,base64=1,manufacturer=[A-Za-z0-9+/=]+$/);
    expect(readSmbios(next)).toEqual(v);
    expect(buildSmbios('product=old', readSmbios('product=old'))).toBe('product=old');
  });
});

describe('container options', () => {
  it('features keep what the form does not show', () => {
    const raw = 'force_rw_sys=1,mount=nfs;ext4,nesting=1';
    expect(readFeatures(raw)).toMatchObject({ nesting: true, nfs: true, cifs: false });
    expect(buildFeatures(raw, { nesting: '1', fuse: '', mknod: '' })).toBe(raw);
    expect(buildFeatures(raw, { nesting: '', nfs: '', cifs: '1' })).toBe('force_rw_sys=1,mount=ext4;cifs');
  });
  it('environment variables', () => {
    expect(buildEnv('A=1\r\n\nB=x y')).toBe('A=1\0B=x y');
    expect(readEnv('A=1\0B=x y')).toBe('A=1\nB=x y');
    expect(envCheck('A=1\n\nB=')).toBeUndefined();
    expect(envCheck('A=1\nnope')).toMatch(/nope/);
  });
});

describe('boot order', () => {
  const cfg = { scsi0: 'a:vm-1-disk-0,size=8G', scsi10: 'a:b', scsi2: 'a:c', ide2: 'none,media=cdrom', ide0: 'a:vm-1-cloudinit,media=cdrom', net0: 'virtio=x', usb0: 'spice', usb1: 'host=1-2', hostpci0: '01:00', efidisk0: 'a:e', scsihw: 'lsi', unused0: 'a:z' };
  it('lists what can boot', () => expect(bootable(cfg)).toEqual(['hostpci0', 'ide2', 'net0', 'scsi0', 'scsi2', 'scsi10', 'usb1']));
  it('reads the list, leaving out what is gone', () => expect(readBoot({ ...cfg, boot: 'order=scsi0;sata5;net0' })).toEqual(['scsi0', 'net0']));
  it('reads the old letters', () => {
    expect(readBoot({ ...cfg, bootdisk: 'scsi2' })).toEqual(['scsi2', 'ide2', 'net0']);
    expect(readBoot({ ...cfg, boot: 'dc', bootdisk: 'scsi0' })).toEqual(['ide2', 'scsi0']);
    expect(readBoot({ ...cfg, boot: 'order=' })).toEqual([]);
  });
  it('writes the list', () => expect(buildBoot(['scsi0', 'net0'])).toBe('order=scsi0;net0'));
});

describe('passthrough', () => {
  it('reads each way to name a device', () => {
    expect(['host=1234:abcd,usb3=1', '1-2.1', 'spice', 'mapping=stick', ''].map(target)).toEqual(['host=1234:abcd', 'host=1-2.1', 'spice', 'mapping=stick', '']);
  });
  it('USB', () => {
    expect(buildUsb('', { usb: 'mapping=stick', usb3: '1' })).toBe('mapping=stick,usb3=1');
    expect(buildUsb('', { usb: 'spice', usb3: '' })).toBe('host=spice');
    expect(buildUsb('spice', { usb: 'spice', usb3: '' })).toBe('spice');
    expect(buildUsb('host=1-2,usb3=1', { usb: 'mapping=stick', usb3: '1' })).toBe('mapping=stick,usb3=1');
  });
  it('PCI', () => {
    expect(buildPci('', { pci: 'host=0000:01:00.0', allfn: '1', pcie: '1', rombar: '1' })).toBe('host=0000:01:00,pcie=1');
    expect(buildPci('', { pci: 'mapping=gpu', allfn: '1', xvga: '1', rombar: '', mdev: 'i915-1' })).toBe('mapping=gpu,x-vga=1,rombar=0,mdev=i915-1');
  });
  it('an untouched PCI device stays as written, with its hidden settings', () => {
    expect(buildPci('01:00,romfile=x.rom', { pci: 'host=0000:01:00.0', allfn: '1', rombar: '1' })).toBe('01:00,romfile=x.rom');
    expect(buildPci('host=01:00.0;01:00.1,pcie=1', { pci: 'host=0000:01:00.0;0000:01:00.1', pcie: '1', rombar: '1' })).toBe('host=01:00.0;01:00.1,pcie=1');
  });
  it('container devices', () => {
    expect(buildDev(undefined, { path: '/dev/ttyUSB0', uid: '', gid: '20', mode: '0660', ro: '' })).toBe('path=/dev/ttyUSB0,gid=20,mode=0660');
    expect(buildDev('/dev/a,gid=5', { path: '/dev/a', gid: '5', ro: '' })).toBe('/dev/a,gid=5');
    expect(buildDev('/dev/a,gid=5', { path: '/dev/b', gid: '', ro: '1' })).toBe('path=/dev/b,deny-write=1');
  });
});

describe('Cloud-Init', () => {
  it('finds the drive on any kind of storage', () => {
    expect(ciDrive({ ide2: 'local-lvm:vm-100-cloudinit,media=cdrom' })).toBe('ide2');
    expect(ciDrive({ scsi1: 'local:100/vm-100-cloudinit.qcow2,media=cdrom' })).toBe('scsi1');
    expect(ciDrive({ ide2: 'local:iso/my-cloudinit.iso,media=cdrom', name: 'cloudinit' })).toBe('');
  });
  const key = 'ssh-ed25519 AAAAC3Nza+C1/lZDI1 user@desk (home)';
  it('keys are encoded whole and come back', () => {
    const e = buildKeys(`${key}\n\n${key}\n`);
    expect(e).toMatch(/^[-%\w.~]+$/);
    expect(readKeys(e)).toBe(`${key}\n${key}`);
    expect(keyNames(e)[0]).toBe('user@desk (home)');
  });
  it('spots what is not a public key', () => {
    expect(keysCheck(key)).toBeUndefined();
    expect(keysCheck(`${key}\n-----BEGIN OPENSSH PRIVATE KEY-----`)).toMatch(/Line 2/);
  });
  it('addresses', () => {
    expect(readIp(undefined)).toMatchObject({ mode4: 'dhcp', mode6: 'none' });
    expect(readIp('ip6=auto')).toMatchObject({ mode4: 'none', mode6: 'auto' });
    expect(buildIp(undefined, { mode4: 'dhcp', mode6: 'none' })).toBe('');
    expect(buildIp(undefined, { mode4: 'static', ip: '192.0.2.5/24', gw: '192.0.2.1', mode6: 'auto' })).toBe('ip=192.0.2.5/24,gw=192.0.2.1,ip6=auto');
    expect(buildIp('gw=192.0.2.1,ip=192.0.2.5/24', { mode4: 'dhcp', mode6: 'none' })).toBe('ip=dhcp');
  });
});
