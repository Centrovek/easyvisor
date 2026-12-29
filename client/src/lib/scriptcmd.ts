// The commands that run a community script in a node's shell, and the settings
// an install form gives. The same settings go to the agent when it runs as a task.
import type { Script, Version } from './scripts';
import type { Details } from './scriptparse';

export type Vars = Record<string, string>;
const BASE = 'https://raw.githubusercontent.com/community-scripts';
const quote = (v: string) => (/^[\w./:@%+=,-]+$/.test(v) ? v : `'${v.replace(/'/g, "'\\''")}'`);
const words = (o: Vars) => Object.entries(o).map(([k, v]) => `${k}=${quote(v)}`).join(' ');
const pinned = (at: Version): Vars => ({ COMMUNITY_SCRIPTS_URL: `${BASE}/ProxmoxVE/${at.sha}`, COMMUNITY_SCRIPTS_CORE_URL: `${BASE}/core/${at.core}` });
const load = (at: Version, s: Script) => `bash -c "$(curl -fsSL ${BASE}/ProxmoxVE/${at.sha}/${s.path})"`;
/** The scripts write the version they ran from into the container's own "update" command, which would then stay there. */
const unpin = (at: Version, vmid: string | number) => `pct exec ${vmid} -- sed -i 's#/ProxmoxVE/${at.sha}#/ProxmoxVE/main#g;s#/core/${at.core}#/core/main#g' /usr/bin/update`;

/** Any script, asking its own questions. */
export const runCommand = (at: Version, s: Script) => `env ${words(pinned(at))} ${load(at, s)}`;
/** A container, with its settings given. Without the secret ones, which would stay in the shell's history. */
export function installCommand(at: Version, s: Script, vmid: string, vars: Vars, secret: Set<string> = new Set()): string {
  const open = Object.fromEntries(Object.entries(vars).filter(([k]) => !secret.has(k)));
  return `env ${words({ ...pinned(at), mode: 'generated', var_ctid: vmid, ...open })} ${load(at, s)} && ${unpin(at, vmid)}`;
}
export const FORCE: Vars = { var_ignore_disable: 'yes', var_ignore_os_mismatch: 'yes', var_force_breaking_update: 'yes' };
export const updateCommand = (at: Version, s: Script, vmid: string | number, force = false) =>
  `pct exec ${vmid} -- env ${words({ TERM: 'xterm-256color', ...pinned(at), ...(force ? FORCE : {}) })} ${load(at, s)}; ${unpin(at, vmid)}`;

const yes = (x: string) => (x ? 'yes' : 'no');
/** The form's values (scriptrun.ts) as the scripts' settings. Empty ones are left out, so the script's own default counts. */
export function installVars(d: Details, v: Vars): Vars {
  const sys = v.system || d.vars.os || '';
  const of = (k: string) => v[`${k}_${sys}`] ?? v[k] ?? '';
  const fixed = v.net === 'static';
  const o: Vars = {
    var_hostname: v.hostname, var_cpu: of('cpu'), var_ram: of('ram'), var_disk: of('disk'),
    var_os: sys, var_version: d.systems[sys]?.version ?? d.vars.version ?? '', var_unprivileged: v.unprivileged ? '1' : '0',
    var_container_storage: v.storage, var_template_storage: v.templates, var_brg: v.bridge,
    var_net: fixed ? v.ip : 'dhcp', var_gateway: fixed ? v.gw : '', var_ipv6_method: v.ipv6, var_vlan: v.vlan, var_mtu: v.mtu, var_ns: v.dns, var_searchdomain: v.search,
    var_pw: v.password, var_ssh: yes(v.ssh), var_ssh_authorized_key: v.keys?.trim(), var_tags: v.tags?.trim().replace(/[,\s]+/g, ';'),
    var_protection: yes(v.protection), var_verbose: yes(v.verbose),
  };
  for (const k of ['gpu', 'tun', 'fuse']) if (v[k] !== undefined) o[`var_${k}`] = yes(v[k]);
  for (const q of d.questions) o[`var_${q.v}`] = (v[`q_${q.v}`] ?? '').trim();
  return Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined && x !== ''));
}
export const secrets = (d: Details) => new Set(['var_pw', ...d.questions.filter((q) => q.secret).map((q) => `var_${q.v}`)]);
