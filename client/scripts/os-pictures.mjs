// The pictures of operating systems, for src/lib/ospictures.gen.ts, from Simple
// Icons (CC0). They are part of Easyvisor, so showing them asks nobody.
//
//   npm pack simple-icons && tar xzf simple-icons-*.tgz
//   node scripts/os-pictures.mjs package
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** [key, its file, its name, a colour for the ones that are black] */
const LIST = [['almalinux', 'almalinux', 'AlmaLinux'], ['alpine', 'alpinelinux', 'Alpine Linux'], ['archlinux', 'archlinux', 'Arch Linux'], ['centos', 'centos', 'CentOS'], ['debian', 'debian', 'Debian'], ['devuan', 'devuan', 'Devuan'],
  ['fedora', 'fedora', 'Fedora'], ['freebsd', 'freebsd', 'FreeBSD'], ['gentoo', 'gentoo', 'Gentoo'], ['kali', 'kalilinux', 'Kali Linux'], ['linux', 'linux', 'Linux'], ['linuxmint', 'linuxmint', 'Linux Mint'], ['manjaro', 'manjaro', 'Manjaro'],
  ['netbsd', 'netbsd', 'NetBSD'], ['nixos', 'nixos', 'NixOS'], ['openbsd', 'openbsd', 'OpenBSD'], ['opensuse', 'opensuse', 'openSUSE'], ['openwrt', 'openwrt', 'OpenWrt'], ['redhat', 'redhat', 'Red Hat'], ['rocky', 'rockylinux', 'Rocky Linux'], ['ubuntu', 'ubuntu', 'Ubuntu']];
const from = resolve(process.argv[2] ?? 'package');
const { version } = JSON.parse(readFileSync(`${from}/package.json`, 'utf8'));
const all = JSON.parse(readFileSync(`${from}/data/simple-icons.json`, 'utf8'));
const plain = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const rows = LIST.map(([key, file, name]) => {
  const d = readFileSync(`${from}/icons/${file}.svg`, 'utf8').match(/<path d="([^"]+)"/)[1];
  const hex = (Array.isArray(all) ? all : all.icons).find((x) => plain(x.slug ?? x.title) === file || plain(x.title) === file)?.hex;
  if (!hex) throw new Error(`No colour for ${file}`);
  return [key, name, hex, d];
});
writeFileSync(resolve(import.meta.dirname, '../src/lib/ospictures.gen.ts'), `// Made by scripts/os-pictures.mjs; don't edit.
// From Simple Icons ${version} (https://simpleicons.org, CC0 1.0). The names and logos belong to their owners.
/** [key, name, colour, path in a square of 24] */
export const OS_PICTURES: [string, string, string, string][] = [
${rows.map((r) => '  ' + JSON.stringify(r)).join(',\n')},
];
`);
console.log(`${rows.length} pictures`);
