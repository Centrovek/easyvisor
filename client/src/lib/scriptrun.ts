// Installing and updating with a community script: everything it needs is asked
// in one form, then it runs as a Proxmox task (through Easyvisor's agent) or in
// a node's shell.
import { opt, waitTask } from './api';
import { askInstall } from './agentask';
import { agentDo, canStartAgent, startAgent } from './agent.svelte';
import type { Res } from './cluster.svelte';
import { ask } from './confirm.svelte';
import { openConsole } from './consoles.svelte';
import { myBridges, idCheck, nextId, num, online, storages } from './creators';
import { need } from './rights.svelte';
import { openForm, type Field, type Opt, type Vals } from './form.svelte';
import { installCommand, installVars, runCommand, secrets, updateCommand } from './scriptcmd';
import { iconName, kindInfo, versions, type Catalog, type Details, type Past, type Script, type Version } from './scripts';
import { accepted, oneKey, setup } from './scriptsetup.svelte';

const HOW: Opt[] = [['task', 'as a Proxmox task'], ['shell', 'in a shell, where you can watch and answer it']];
const howField = (): Field => ({ k: 'how', label: 'Run it', type: 'select', wide: true, def: canStartAgent() ? setup.how : 'shell', options: canStartAgent() ? HOW : [HOW[1]],
  help: canStartAgent() ? undefined : 'As a task needs root@pam, because these scripts run as root on the node' });
/** The nodes the user may run something on: a shell and the agent both need the console. */
export const shellNodes = () => online().filter(([n]) => !need('Sys.Console', `/nodes/${n}`));
/** What a user lacks to see every storage, or to use every network; '' when nothing. */
const noStorages = () => need('Datastore.Audit|Datastore.AllocateSpace', '/storage');
const noNetworks = () => need('SDN.Use', '/sdn');
/** Choices for a setting. A user who sees none leaves it to the script, and is told what they lack. */
const orScript = (lack: string, l: Opt[]): Opt[] => (l.length || !lack ? l : [['', `as the script decides (${lack.replace(/\.$/, '')})`]]);
const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const isIp = (x: string) => !!x.match(ipv4)?.slice(1).every((n) => +n < 256);
const once = (s: string | undefined) => (s && s.length > 300 ? s.slice(0, 300) + '…' : s);

/** What the app asks for itself, as fields. */
function questionFields(d: Details): Field[] {
  return d.questions.map((q): Field => {
    const base: Field = { k: `q_${q.v}`, label: q.label, def: q.def, req: q.req, help: once(q.help), wide: q.label.length > 34 || (q.help ?? '').length > 60 };
    if (q.options) return { ...base, type: 'select', options: q.options };
    if (q.secret) return { ...base, type: 'password', show: (v) => v.how !== 'shell', help: base.help ?? (q.req ? undefined : 'Empty: the script makes one up, or goes without') };
    return { ...base, placeholder: q.hint };
  });
}

const sizes = (d: Details): Field[] => {
  const of = (vars: Record<string, string>, sys?: string): Field[] => {
    const end = sys ? `_${sys}` : '', show = sys ? (v: Vals) => v.system === sys : undefined;
    return [
      { k: 'cpu' + end, label: 'CPU cores', def: vars.cpu ?? d.vars.cpu, req: true, show, check: num(1, 512) },
      { k: 'ram' + end, label: 'Memory', unit: 'MB', def: vars.ram ?? d.vars.ram, req: true, show, check: num(64) },
      { k: 'disk' + end, label: 'Disk', unit: 'GB', def: vars.disk ?? d.vars.disk, req: true, show, check: num(1) },
    ];
  };
  const l = Object.entries(d.systems);
  return l.length ? l.flatMap(([s, vars]) => of(vars, s)) : of(d.vars);
};

export function installForm(cat: Catalog, s: Script, d: Details, node = shellNodes()[0]?.[0] ?? '') {
  if (!accepted()) return;
  const systems = Object.entries(d.systems);
  const hidden = secrets(d);
  let end = 'OK';
  let made: { node: string; vmid: string } | null = null;
  openForm({
    title: `Install ${d.app ?? s.name}`,
    ok: (v) => (v.how === 'shell' ? `Open a shell on ${v.node}` : 'Install'), long: true,
    intro: 'Makes a new container and installs the app in it. Everything it needs to know is asked here.',
    warn: (v) => (v.how !== 'shell' ? undefined : hidden.size > 1 ? 'Passwords and keys are left out of the command, because the shell keeps a history. The script asks for them, or makes them up.' : 'The root password is left out of the command, because the shell keeps a history. Set one afterwards if you need it.'),
    fields: [
      { k: 'hostname', label: 'Name', def: s.slug.slice(0, 63), req: true, check: (x) => (/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(x) ? undefined : 'Small letters, digits and - only.') },
      { k: 'node', label: 'Node', type: 'select', options: shellNodes, def: node },
      ...(systems.length > 1 ? [{ k: 'system', label: 'System', type: 'select', def: d.vars.os, options: systems.map(([x, o]): Opt => [x, `${x} ${o.version ?? ''}`]) } satisfies Field] : []),
      ...sizes(d),
      { k: 'storage', label: 'Disk storage', type: 'select', req: !noStorages(), def: setup.storage, options: async (v) => orScript(noStorages(), await storages(v.node, 'rootdir')) },
      { k: 'bridge', label: 'Network', type: 'select', req: !noNetworks(), def: setup.bridge, options: async (v) => orScript(noNetworks(), await myBridges(v.node)) },
      { k: 'net', label: 'IP address', type: 'select', options: [['dhcp', 'from the network (DHCP)'], ['static', 'a fixed one']] },
      { k: 'ip', label: 'Address', req: true, placeholder: '192.0.2.10/24', show: (v) => v.net === 'static', check: (x) => { const [a, p] = x.split('/'); return isIp(a) && /^\d+$/.test(p ?? '') && +p <= 32 ? undefined : 'Like 192.0.2.10/24.'; } },
      { k: 'gw', label: 'Gateway', req: true, show: (v) => v.net === 'static', check: (x) => (isIp(x) ? undefined : 'An IPv4 address.') },
      ...questionFields(d),
      { k: 'password', label: 'Root password', type: 'password', show: (v) => v.how !== 'shell', help: 'Empty: none, and its shell opens without a login', check: (x) => (x.length >= 5 && !/^-|\s/.test(x) ? undefined : 'At least 5 characters, no spaces, not starting with -.') },
      howField(),
      { k: 'vmid', label: 'Guest ID', def: nextId, req: true, check: idCheck, more: true },
      { k: 'templates', label: 'Template storage', type: 'select', req: !noStorages(), def: setup.templates, options: async (v) => orScript(noStorages(), await storages(v.node, 'vztmpl')), help: 'Where the system it starts from is kept', more: true },
      { k: 'vlan', label: 'VLAN tag', placeholder: 'none', check: num(1, 4094), more: true },
      { k: 'mtu', label: 'MTU', placeholder: "the network's", check: num(576, 65535), more: true },
      { k: 'ipv6', label: 'IPv6', type: 'select', def: 'auto', options: [['auto', 'by itself (SLAAC)'], ['dhcp', 'DHCP'], ['none', 'none']], more: true },
      { k: 'dns', label: 'DNS server', placeholder: "the node's", check: (x) => (/^[0-9a-f.:]+$/i.test(x) ? undefined : 'One address.'), help: 'With an address from DHCP, the network’s own DNS server is usually used instead', more: true },
      { k: 'search', label: 'DNS search domain', placeholder: "the node's", check: (x) => (/^[a-z0-9.-]+$/i.test(x) ? undefined : 'A domain.'), more: true },
      { k: 'tags', label: 'Tags', def: d.tags.join(';'), help: '“community-script” is added', check: (x) => (/^[a-z0-9_.+;, -]+$/i.test(x) ? undefined : 'Letters, digits, _ . + - only.'), more: true },
      { k: 'keys', label: 'SSH public key', type: 'textarea', def: setup.keys, check: (x) => (oneKey(x) ? undefined : 'One public key, on one line.'), more: true },
      { k: 'ssh', label: 'Let root sign in over SSH', type: 'check', def: setup.keys ? '1' : '', more: true },
      { k: 'unprivileged', label: 'Unprivileged (recommended)', type: 'check', def: (d.vars.unprivileged ?? '1') === '1' ? '1' : '', help: d.vars.unprivileged === '0' ? 'This script normally makes a privileged one' : undefined, more: true },
      ...([['gpu', "Use the node's graphics card"], ['tun', 'Allow VPN devices (TUN)'], ['fuse', 'Allow FUSE']] as const).filter(([k]) => d.vars[k]).map(([k, label]): Field => ({ k, label, type: 'check', def: d.vars[k] === 'yes' ? '1' : '', more: true })),
      { k: 'protection', label: 'Protect it from being destroyed', type: 'check', more: true },
      { k: 'verbose', label: 'Keep everything the script prints', type: 'check', help: 'For finding out what went wrong', more: true },
    ],
    submit: async (v, ctx) => {
      const vars = installVars(d, v);
      if (v.how === 'shell') { openConsole({ kind: 'shell', node: v.node, run: installCommand(cat, s, v.vmid, vars, hidden) }); return; }
      if (!d.pinnable) throw new Error("This script can't be tied to one version of the code it shares with the others, so it only runs in a shell.");
      ctx.say('Starting the agent…');
      if (!(await startAgent(v.node, askInstall(v.node, 'continue')))) throw new Error('Nothing was installed. You can also run it in a shell.');
      made = { node: v.node, vmid: v.vmid };
      return { ...(await agentDo<{ upid: string }>(v.node, 'script', { what: 'install', slug: s.slug, icon: iconName(s), commit: cat.sha, core: cat.core, vmid: v.vmid, vars, stats: setup.stats })), node: v.node };
    },
    wait: async (n, upid) => (end = await waitTask(n, upid, 6 * 3600)),
    done: () => { if (made) void installedNote(made, d.app ?? s.name, s.port, end); },
  });
}

async function installedNote({ node, vmid }: { node: string; vmid: string }, app: string, port: number | undefined, end: string) {
  const l = port ? await opt<any[]>(`/nodes/${node}/lxc/${vmid}/interfaces`) : null;
  const ip = l?.filter((x) => x.name !== 'lo').map((x) => String(x.inet ?? '').split('/')[0]).find(isIp);
  await ask({ level: 'block', title: `${app} is installed`, body: `It is container ${vmid} on ${node}.${ip ? ' Its web page usually answers here once it has started:' : ''}`,
    link: ip ? { href: `http://${ip}:${port}`, label: `http://${ip}:${port}` } : undefined,
    facts: end.startsWith('WARNINGS') ? [{ k: 'w', t: 'It ended with a warning. The task’s log says which' }] : undefined });
}

/** VMs, add-ons and tools ask their own questions, so they run in a shell. */
export const runForm = (cat: Catalog, s: Script, node = shellNodes()[0]?.[0] ?? '') => accepted() && openForm({
  title: `${kindInfo(s.kind).verb}: ${s.name}`, ok: (v) => `Open a shell on ${v.node}`,
  intro: `${kindInfo(s.kind).how} It asks its own questions, so it runs in a shell. The command is typed there; press Enter to start it.`,
  fields: [{ k: 'node', label: 'Node', type: 'select', options: shellNodes, def: node }],
  submit: async (v) => { openConsole({ kind: 'shell', node: v.node, run: runCommand(cat, s) }); },
});

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
/** Update a container that a script made. */
export function updateForm(cat: Catalog, s: Script, g: Res) {
  if (!accepted()) return;
  const node = g.node!, name = g.name ?? String(g.vmid);
  let past: Past[] = [];
  let end = 'OK';
  const at = (v: Vals): Version => past.find((x) => x.sha === v.version) ?? cat;
  openForm({
    title: `Update ${name}`, long: true,
    ok: (v) => (v.how === 'shell' ? `Open a shell on ${node}` : v.force ? 'Update anyway' : 'Update'),
    intro: `Runs the update part of the ${s.name} script in the container. The app may stop for a moment. Easyvisor doesn't make a backup or a snapshot first.`,
    warn: (v) => (v.force ? 'The script skips its own checks: updates its makers have turned off, a system it wasn’t made for, and changes that need work by hand. Make a snapshot first.' : undefined),
    fields: [
      { k: 'version', label: 'Version of the script', type: 'select', wide: true, def: 'new', help: 'An earlier one helps when the newest is broken. The app itself usually still goes to its own newest version',
        options: async () => {
          try { past = (await versions(s)).filter((x) => x.sha !== cat.sha); } catch { past = []; }
          return [['new', `the newest (${cat.sha.slice(0, 7)})`], ...past.map((x): Opt => [x.sha, `${day(x.date)} · ${x.what}`])];
        } },
      { k: 'force', label: 'Update even if the script says it isn’t needed', type: 'check', help: 'Installs the app’s version again, and skips the checks that would stop it' },
      howField(),
    ],
    submit: async (v, ctx) => {
      const w = at(v);
      if (v.how === 'shell') { openConsole({ kind: 'shell', node, run: updateCommand(w, s, g.vmid!, !!v.force) }); return; }
      ctx.say('Starting the agent…');
      if (!(await startAgent(node, askInstall(node, 'continue')))) throw new Error('Nothing was updated. You can also run it in a shell.');
      return { ...(await agentDo<{ upid: string }>(node, 'script', { what: 'update', slug: s.slug, icon: iconName(s), commit: w.sha, core: w.core, vmid: String(g.vmid), vars: {}, stats: '', force: !!v.force })), node };
    },
    wait: async (n, upid) => (end = await waitTask(n, upid, 6 * 3600)),
    done: () => { if (end.startsWith('WARNINGS')) void ask({ level: 'block', title: `${name}: the script reported a problem`, body: 'It ended normally, but said something went wrong or that it can’t update this. The task’s log has its words.' }); },
  });
}
