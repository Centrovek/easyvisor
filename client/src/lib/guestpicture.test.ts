import { describe, expect, it } from 'vitest';
import { notesOf, osOf, otherProject, pickedOf, picturesOf, srcsOf, typedPicture, withPicked } from './guestpicture';

const made = "<div align='center'><h2>AdGuard Home LXC</h2><a href='https://community-scripts.org'>x</a></div>";
describe('the picture of a guest', () => {
  it('goes in the order that was asked for', () => {
    const cfg = { tags: 'adblock;community-script', hostname: 'adguard', ostype: 'debian', description: withPicked(`${made} https://github.com/someone/ProxmoxVED/issues`, 'icon:plex') };
    expect(picturesOf('lxc', cfg)).toEqual(['icon:plex', 'icon:adguard-home', 'https://github.com/someone.png?size=80', 'logo', 'os:debian']);
  });
  it('uses the project logo when it is not clear which script it was', () => expect(picturesOf('lxc', { tags: 'community-script', hostname: 'zzz', ostype: 'alpine' })).toEqual(['logo', 'os:alpine']));
  it('uses the operating system for other guests', () => {
    expect(picturesOf('lxc', { hostname: 'adguard', ostype: 'ubuntu' })).toEqual(['os:ubuntu']);
    expect(picturesOf('qemu', { name: 'win', ostype: 'win11' })).toEqual(['os:windows']);
    expect(picturesOf('qemu', { name: 'x', ostype: 'l26' }, 'debian')).toEqual(['os:debian']);
    expect(picturesOf('qemu', { name: 'x', ostype: 'l26' }, 'something')).toEqual(['os:linux']);
    expect(picturesOf('qemu', { name: 'x', ostype: 'other' })).toEqual([]);
    expect(picturesOf('lxc', { ostype: 'unmanaged' })).toEqual([]);
  });
  it('knows the names the guest agent uses', () => { expect(osOf('l26', 'rhel')).toBe('redhat'); expect(osOf('win10', 'mswindows')).toBe('windows'); expect(osOf()).toBe(''); });
  it('does not take an app or the main project for a copy of it', () => {
    expect(otherProject('https://github.com/community-scripts/ProxmoxVE/issues')).toBe('');
    expect(otherProject('https://github.com/AdguardTeam/AdGuardHome')).toBe('');
    expect(otherProject('https://raw.githubusercontent.com/me/ProxmoxVE/main/x.png')).toBe('me');
  });
  it('has something to load for each', () => { for (const s of srcsOf(['logo', 'os:debian', 'os:windows', 'icon:plex', 'https://a.example/x.png'])) expect(s).toMatch(/^(data:image\/|https:\/\/|\/)/); });
});
describe('a picked picture', () => {
  it('is kept in the notes, out of sight', () => {
    const n = withPicked('# Hello\n', 'os:debian');
    expect(pickedOf(n)).toBe('os:debian'); expect(notesOf(n)).toBe('# Hello');
    expect(pickedOf(withPicked(n, 'icon:plex'))).toBe('icon:plex'); expect(withPicked(n, '')).toBe('# Hello');
    expect(notesOf(withPicked('', 'icon:plex'))).toBe(''); expect(notesOf('a <!-- mine -->')).toBe('a <!-- mine -->');
  });
  it('takes only names and https addresses', () => {
    expect(typedPicture('Home Assistant')).toBe('icon:home-assistant'); expect(typedPicture('https://a.example/x.png')).toBe('https://a.example/x.png');
    for (const x of ['http://a.example/x.png', '../x', 'https://a.example/--><script>', 'a"b', '']) expect(typedPicture(x)).toBe(null);
    expect(pickedOf('<!-- easyvisor-icon: javascript:alert(1) -->')).toBe('');
  });
});
