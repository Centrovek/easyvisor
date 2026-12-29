// Writes src/lib/fwmacros.gen.ts: the protocol and ports behind each firewall
// service ("macro"), which Proxmox's API doesn't give. They are read from
// Proxmox's own firewall code (AGPL-3.0, like Easyvisor).
//   node scripts/fw-macros.mjs [a local Firewall.pm]
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const FROM = 'https://raw.githubusercontent.com/proxmox/pve-firewall/master/src/PVE/Firewall.pm';
const src = process.argv[2] ? readFileSync(process.argv[2], 'utf8') : await (await fetch(FROM)).text();
const out = {};
for (const table of ['pve_fw_macros', 'pve_ipv6fw_macros']) {
  const body = src.match(new RegExp(`^my \\$${table} = \\{\\n([\\s\\S]*?)^\\};`, 'm'))?.[1];
  if (!body) throw new Error(`${table} not found`);
  for (const [, name, text] of body.matchAll(/^    '?([\w-]+)'? => \[([\s\S]*?)^    \],/gm)) {
    const l = [...text.matchAll(/\{([^}]*)\}/g)].map(([, m]) => Object.fromEntries([...m.matchAll(/'?([\w-]+)'? => '([^']*)'/g)].map((x) => [x[1], x[2]])));
    out[name] ??= l.map((m) => [m.proto ?? '', m['icmp-type'] ?? m.dport ?? '', m.sport ?? '']);
  }
}
const names = Object.keys(out).sort();
if (names.length < 50 || out.SSH?.[0]?.[1] !== '22') throw new Error('Read it wrong');
writeFileSync(resolve(import.meta.dirname, '../src/lib/fwmacros.gen.ts'), `// Made by scripts/fw-macros.mjs; don't edit.
// From Proxmox VE's firewall (pve-firewall, src/PVE/Firewall.pm), AGPL-3.0, Copyright Proxmox Server Solutions GmbH.
/** Service: [protocol, destination port or ICMP type, source port] for each thing it matches. */
export const MACROS: Record<string, [string, string, string][]> = {
${names.map((n) => `  ${JSON.stringify(n)}: ${JSON.stringify(out[n])},`).join('\n')}
};
`);
console.log(`${names.length} services`);
