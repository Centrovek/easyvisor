import { describe, it, expect } from 'vitest';
import { buildDisk, buildCd, buildVmNic, buildCtNic, buildMount, vmNic, macCheck, ipCheck, mountOptionsCheck } from './devices';

const disk = { backup: '1', replicate: '1' };

describe('editing a VM disk', () => {
  const raw = 'local-lvm:vm-100-disk-0,discard=on,iothread=1,serial=abc,size=32G';
  it('changes nothing when nothing was changed', () => expect(buildDisk('scsi0', raw, { ...disk, discard: '1', iothread: '1' })).toBe(raw));
  it('keeps the parts the form does not show', () => {
    expect(buildDisk('scsi0', raw, { ...disk, cache: 'writeback', ssd: '1' })).toBe('local-lvm:vm-100-disk-0,serial=abc,size=32G,cache=writeback,ssd=1');
  });
  it('writes only what differs from the default', () => {
    expect(buildDisk('scsi0', 'a:b', { backup: '', replicate: '' })).toBe('a:b,backup=0,replicate=0');
    expect(buildDisk('scsi0', 'a:b,backup=0,replicate=no', disk)).toBe('a:b');
  });
  it("reads Proxmox's other ways to say on", () => expect(buildDisk('scsi0', 'a:b,ssd=on,ro=yes', { ...disk, ssd: '1', ro: '1' })).toBe('a:b,ssd=on,ro=yes'));
  it('leaves out what the bus lacks', () => {
    expect(buildDisk('virtio0', 'a:b', { ...disk, ssd: '1' })).toBe('a:b');
    expect(buildDisk('sata0', 'a:b', { ...disk, iothread: '1', ro: '1' })).toBe('a:b');
  });
  it('sets and clears limits', () => expect(buildDisk('scsi0', 'a:b,mbps_rd=10', { ...disk, mbps_rd: '', iops_wr: '500' })).toBe('a:b,iops_wr=500'));
});

describe('changing a CD', () => {
  it('drops the old size', () => expect(buildCd('local:iso/a.iso,media=cdrom,size=600M', 'local:iso/b.iso')).toBe('local:iso/b.iso,media=cdrom'));
  it('empties the drive', () => expect(buildCd('local:iso/a.iso,media=cdrom', 'none')).toBe('none,media=cdrom'));
});

describe('editing a VM network card', () => {
  const raw = 'virtio=BC:24:11:00:00:01,bridge=vmbr0,firewall=1,queues=4,trunks=2;3';
  const v = { model: 'virtio', mac: 'BC:24:11:00:00:01', bridge: 'vmbr0', firewall: '1', queues: '4' };
  it('changes nothing when nothing was changed', () => expect(buildVmNic(raw, v)).toBe(raw));
  it('changes the VLAN and keeps the MAC', () => expect(buildVmNic(raw, { ...v, vlan: '20' })).toBe(raw + ',tag=20'));
  it('drops queues and MTU for other models', () => {
    expect(buildVmNic(raw + ',mtu=1', { ...v, model: 'e1000', mtu: '1' })).toBe('e1000=BC:24:11:00:00:01,bridge=vmbr0,firewall=1,trunks=2;3');
  });
  it('asks for a new MAC when it is emptied', () => expect(buildVmNic(raw, { ...v, mac: '' })).toMatch(/^virtio,bridge=vmbr0/));
  it('reads any model', () => expect(vmNic('e1000-82545em=BC:24:11:00:00:01,bridge=vmbr0')).toMatchObject({ model: 'e1000-82545em', mac: 'BC:24:11:00:00:01' }));
});

describe('editing a container network card', () => {
  const raw = 'name=eth0,bridge=vmbr0,gw=192.0.2.1,hwaddr=BC:24:11:00:00:02,ip=192.0.2.5/24,type=veth';
  const v = { name: 'eth0', mac: 'BC:24:11:00:00:02', bridge: 'vmbr0', mode4: 'static', ip: '192.0.2.5/24', gw: '192.0.2.1', mode6: 'none' };
  it('changes nothing when nothing was changed', () => expect(buildCtNic(raw, v)).toBe(raw));
  it('changes a fixed address', () => expect(buildCtNic(raw, { ...v, ip: '192.0.2.9/24' })).toContain('ip=192.0.2.9/24'));
  it('drops the gateway with DHCP', () => expect(buildCtNic(raw, { ...v, mode4: 'dhcp' })).toBe('name=eth0,bridge=vmbr0,hwaddr=BC:24:11:00:00:02,ip=dhcp,type=veth'));
  it('adds and removes IPv6', () => {
    expect(buildCtNic(raw, { ...v, mode6: 'auto' })).toBe(raw + ',ip6=auto');
    expect(buildCtNic(raw + ',ip6=2001:db8::5/64,gw6=2001:db8::1', v)).toBe(raw);
  });
  it('leaves "manual" alone', () => expect(buildCtNic('name=eth0,ip=manual', { name: 'eth0', mode4: 'none', mode6: 'none' })).toBe('name=eth0,ip=manual'));
});

describe('editing a container disk', () => {
  it('edits a mount point', () => {
    expect(buildMount('mp0', 'a:b,mp=/data,size=8G', { path: '/srv', backup: '1', replicate: '1', mountoptions: 'noatime, discard' }, true)).toBe('a:b,mp=/srv,size=8G,backup=1,mountoptions=noatime;discard');
  });
  it('writes no path, backup or read-only on the root disk', () => {
    expect(buildMount('rootfs', 'a:b,size=8G', { path: '/x', backup: '1', ro: '1', replicate: '1', mountoptions: '' }, true)).toBe('a:b,size=8G');
  });
  it('writes no backup, ACL or quota on a folder of the node', () => {
    expect(buildMount('mp0', '/tank/x,mp=/data', { path: '/data', backup: '1', acl: '1', quota: '1', replicate: '1', mountoptions: '' }, false)).toBe('/tank/x,mp=/data');
  });
});

describe('checks', () => {
  it('MAC addresses', () => {
    expect(macCheck('BC:24:11:00:00:01')).toBeUndefined();
    for (const x of ['BD:24:11:00:00:01', 'BC:24:11:00:00', 'x']) expect(macCheck(x)).toBeTruthy();
  });
  it('IP addresses', () => {
    expect(ipCheck.ip('192.0.2.1/24')).toBeUndefined();
    for (const x of ['192.0.2.1', '192.0.2.300/24', '192.0.2.1/33']) expect(ipCheck.ip(x)).toBeTruthy();
    expect(ipCheck.ip6('2001:db8::1/64')).toBeUndefined();
    for (const x of ['2001:db8::1', '2001::db8::1/64', '192.0.2.1/24']) expect(ipCheck.ip6(x)).toBeTruthy();
    expect(ipCheck.list('1.1.1.1 2606:4700::1111')).toBeUndefined();
    expect(ipCheck.list('one.one')).toBeTruthy();
  });
  it('mount options', () => {
    expect(mountOptionsCheck('noatime;nosuid')).toBeUndefined();
    expect(mountOptionsCheck('noatime,fast')).toMatch(/fast/);
  });
});
