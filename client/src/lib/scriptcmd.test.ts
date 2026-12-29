import { describe, expect, it } from 'vitest';
import { installCommand, installVars, runCommand, secrets, updateCommand } from './scriptcmd';
import { madeBy, scriptsIn } from './scripts';
import type { Details } from './scriptparse';

const at = { sha: 'a'.repeat(40), core: 'b'.repeat(40) };
const [app] = scriptsIn(['ct/vikunja.sh']);
const d = { vars: { os: 'debian', version: '13', cpu: '1', gpu: 'no' }, systems: {}, questions: [{ v: 'api_key', secret: true }, { v: 'name', secret: false }] } as unknown as Details;

describe('commands for a shell', () => {
  it('fixes both repositories to one version', () => {
    expect(runCommand(at, app)).toBe(`env COMMUNITY_SCRIPTS_URL=https://raw.githubusercontent.com/community-scripts/ProxmoxVE/${at.sha} COMMUNITY_SCRIPTS_CORE_URL=https://raw.githubusercontent.com/community-scripts/core/${at.core} bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/${at.sha}/ct/vikunja.sh)"`);
    expect(updateCommand(at, app, 105)).toMatch(/^pct exec 105 -- env TERM=\S+ COMMUNITY_SCRIPTS_URL=/);
    expect(updateCommand(at, app, 105)).not.toContain('force');
    expect(updateCommand(at, app, 105, true)).toContain('var_force_breaking_update=yes');
  });
  it('keeps passwords out, and a value can not become a command', () => {
    const c = installCommand(at, app, '105', { var_name: `a'; echo OWNED; $(echo OWNED) "b`, var_pw: 'hunter2', var_api_key: 'k3y' }, secrets(d));
    expect(c).not.toMatch(/hunter2|k3y/);
    // everything between the quotes is text to a shell; a quote inside is '\''
    expect(c).toContain(` var_name='a'\\''; echo OWNED; $(echo OWNED) "b' bash -c `);
  });
});

describe('settings for an install', () => {
  const v = { hostname: 'tasks', cpu: '3', ram: '1500', disk: '6', storage: 'lvm', templates: 'local', bridge: 'vmbr0', net: 'dhcp', ip: '1.2.3.4/24', gw: '1.2.3.1', unprivileged: '1', gpu: '', ssh: '', tags: 'a, b', q_api_key: ' k ', q_name: '' };
  it('leaves out what is empty, and a fixed address unless it is chosen', () => {
    expect(installVars(d, v)).toEqual({ var_hostname: 'tasks', var_cpu: '3', var_ram: '1500', var_disk: '6', var_os: 'debian', var_version: '13', var_unprivileged: '1', var_container_storage: 'lvm', var_template_storage: 'local', var_brg: 'vmbr0', var_net: 'dhcp', var_ssh: 'no', var_tags: 'a;b', var_protection: 'no', var_verbose: 'no', var_gpu: 'no', var_api_key: 'k' });
    expect(installVars(d, { ...v, net: 'static' })).toMatchObject({ var_net: '1.2.3.4/24', var_gateway: '1.2.3.1' });
  });
  it('takes the sizes and version of the chosen system', () => {
    const two = { ...d, systems: { debian: { version: '13' }, alpine: { version: '3.24' } } };
    expect(installVars(two, { ...v, system: 'alpine', ram_alpine: '256', ram_debian: '512' })).toMatchObject({ var_os: 'alpine', var_version: '3.24', var_ram: '256' });
  });
});

describe('the list, and what made a guest', () => {
  const l = scriptsIn(['ct/adguard.sh', 'ct/alpine-adguard.sh', 'ct/docker.sh', 'vm/haos-vm.sh', 'tools/pve/clean-lxcs.sh', 'tools/addon/x.sh', 'install/docker-install.sh', 'ct/headers/docker', 'ct/n8n.sh', 'ct/brand-new.sh']);
  const by = (cfg: object, type: 'lxc' | 'qemu' = 'lxc') => madeBy(type, cfg, l)?.slug;
  it('takes the scripts, with a name and category where one is known', () => {
    expect(l.map((s) => s.path)).toEqual(['ct/adguard.sh', 'ct/alpine-adguard.sh', 'ct/docker.sh', 'vm/haos-vm.sh', 'tools/pve/clean-lxcs.sh', 'tools/addon/x.sh', 'ct/n8n.sh', 'ct/brand-new.sh']);
    expect(l[0]).toMatchObject({ kind: 'ct', name: 'AdGuard Home', cats: [5], icon: 'adguard-home', port: 3000 });
    expect(l[1].name).toBe('AdGuard Home (Alpine)');
    expect(l.at(-1)).toMatchObject({ name: 'Brand New', cats: [], icon: undefined });
  });
  it('goes by the link in the notes, then the title, then the name', () => {
    expect(by({ description: "<h2>Whatever</h2><a href='https://community-scripts.org/scripts/docker'>", name: 'n8n' })).toBe('docker');
    expect(by({ tags: 'adblock;community-script', description: "<h2 style='x'>Adguard LXC</h2>", name: 'dns1' })).toBe('adguard');
    expect(by({ tags: 'community-script', name: 'docker' })).toBe('docker');
    expect(by({ tags: 'community-script', name: 'haos' }, 'qemu')).toBe('haos-vm');
    expect(by({ description: 'https://community-scripts.org/scripts/haos' }, 'qemu')).toBe('haos-vm');
  });
  it('leaves other guests alone', () => {
    expect(by({ tags: 'web', name: 'docker', description: 'my docker host' })).toBeUndefined();
    expect(by({ tags: 'community-script', name: 'web' })).toBeUndefined();
  });
});
