// Forms and actions for a node's own settings: network, DNS, time and firewall.
// The rules they follow are in nodenet.ts and nodefw.ts.
import { inText } from './format';
import { get, getAll, opt, write, waitTask, taskOk } from './api';
import { ask, type Fact } from './confirm.svelte';
import { openForm, type Field, type Opt, type Vals } from './form.svelte';
import { addFwRule } from './creators';
import { editFwRule } from './editors';
import { optionsForm } from './firewallforms';
import * as N from './nodenet';
import * as F from './nodefw';

const fail = (title: string, e: unknown) => ask({ level: 'block', title, body: e instanceof Error ? e.message : String(e) });
const num = (min: number, max: number) => (x: string) => (/^\d+$/.test(x) && +x >= min && +x <= max ? undefined : `A whole number from ${min}${max < 1e9 ? ` to ${max}` : ''}.`);
const ipCheck = (x: string) => (N.isIp4(x) || N.isIp6(x) ? undefined : 'An IP address.');

/** The addresses this node is known by: the cluster's, and the one in the address bar if it is this node's. */
export async function nodeAddresses(node: string, net: N.Iface[], diff: string): Promise<{ ips: string[]; clustered: boolean }> {
  const st = (await opt<any[]>('/cluster/status')) ?? [];
  const ip = st.find((x) => x.type === 'node' && x.name === node)?.ip as string | undefined;
  const here = typeof location === 'undefined' ? '' : location.hostname.replace(/^\[|\]$/g, '');
  const ips = new Set<string>(ip ? [ip] : []);
  // In the diff: the address being used right now may be the one that goes away.
  if (net.some((i) => N.hasIp(i, here)) || diff.split('\n').some((l) => l[0] === '-' && N.words(l.slice(1)).some((w) => w.split('/')[0] === here))) ips.add(here);
  return { ips: [...ips], clustered: st.some((x) => x.type === 'cluster') };
}

// ---- network ----------------------------------------------------------------------

const LINUX_MODES: Opt[] = [['balance-rr', 'balance-rr (take turns)'], ['active-backup', 'active-backup (one spare)'], ['balance-xor', 'balance-xor'], ['broadcast', 'broadcast'], ['802.3ad', 'LACP (802.3ad)'], ['balance-tlb', 'balance-tlb'], ['balance-alb', 'balance-alb']];
const OVS_MODES: Opt[] = [['active-backup', 'active-backup (one spare)'], ['balance-slb', 'balance-slb'], ['lacp-balance-slb', 'LACP (balance-slb)'], ['lacp-balance-tcp', 'LACP (balance-tcp)']];

function ifaceFields(type: string, name: (v: Vals) => string, net: N.Iface[], old?: N.Iface): Field[] {
  const d = (k: string) => String(old?.[k] ?? '').trim();
  const list = (k: string) => N.words(old?.[k]).join(' ');
  const known = net.map((i) => i.iface);
  const ports = (x: string) => { const bad = N.words(x).filter((p) => !known.includes(p)); return bad.length ? `Not on this node: ${bad.join(', ')}.` : undefined; };
  const free = net.filter((i) => (i.type === 'eth' || i.type === 'bond') && !net.some((o) => o.iface !== i.iface && N.words(`${o.bridge_ports ?? ''} ${o.slaves ?? ''} ${o.ovs_ports ?? ''} ${o.ovs_bonds ?? ''}`).includes(i.iface))).map((i) => i.iface);
  const freeHelp = free.length ? `Unused now: ${free.join(', ')}` : 'Every port is in use';
  const ovsBridges = net.filter((i) => i.type === 'OVSBridge').map((i): Opt => [i.iface, i.iface]);
  const own: Record<string, Field[]> = {
    bridge: [
      { k: 'bridge_ports', label: 'Ports', def: list('bridge_ports'), check: ports, help: `${freeHelp}. Separate several with spaces` },
      { k: 'bridge_vlan_aware', label: 'VLAN aware', type: 'check', def: old?.bridge_vlan_aware ? '1' : '', help: 'Lets guests on it use VLAN tags' },
      { k: 'bridge_vids', label: 'VLANs allowed', def: d('bridge_vids'), placeholder: '2-4094', show: (v) => !!v.bridge_vlan_aware, check: (x) => (/^\d+(-\d+)?([\s,;]+\d+(-\d+)?)*$/.test(x) ? undefined : 'Numbers and ranges, like 2 4 100-200.') },
    ],
    bond: [
      { k: 'slaves', label: 'Ports to combine', def: list('slaves'), req: true, check: ports, help: `${freeHelp}. Separate them with spaces` },
      { k: 'bond_mode', label: 'Mode', type: 'select', options: LINUX_MODES, def: d('bond_mode') || 'balance-rr' },
      { k: 'bond-primary', label: 'Main port', def: d('bond-primary'), show: (v) => N.needsPrimary(v.bond_mode), check: (x, v) => (N.words(v.slaves).includes(x) ? undefined : 'One of the ports above.') },
      { k: 'bond_xmit_hash_policy', label: 'Share traffic by', type: 'select', options: [['layer2', 'layer2'], ['layer2+3', 'layer2+3'], ['layer3+4', 'layer3+4']], def: d('bond_xmit_hash_policy') || 'layer2', show: (v) => N.needsHash(v.bond_mode) },
    ],
    vlan: [
      { k: 'vlan-raw-device', label: 'On interface', def: d('vlan-raw-device'), req: true, check: ports, show: (v) => N.vlanKind(name(v)) !== 'full' },
      { k: 'vlan-id', label: 'VLAN tag', def: d('vlan-id'), req: true, check: num(1, 4094), show: (v) => N.vlanKind(name(v)) === 'free' },
    ],
    OVSBridge: [
      { k: 'ovs_ports', label: 'Ports', def: list('ovs_ports'), check: ports, help: `${freeHelp}. Separate several with spaces` },
    ],
    OVSBond: [
      { k: 'ovs_bonds', label: 'Ports to combine', def: list('ovs_bonds'), req: true, check: ports, help: freeHelp },
      { k: 'bond_mode', label: 'Mode', type: 'select', options: OVS_MODES, def: d('bond_mode') || 'active-backup' },
    ],
  };
  const tail: Field[] = ['OVSBond', 'OVSIntPort', 'OVSPort'].includes(type) ? [
    { k: 'ovs_bridge', label: 'On OVS bridge', type: 'select', options: ovsBridges, def: d('ovs_bridge'), req: true },
    { k: 'ovs_tag', label: 'VLAN tag', def: d('ovs_tag'), check: num(1, 4094) },
  ] : [];
  const addr: Field[] = N.keysOf(type, 'x').includes('cidr') ? [
    { k: 'cidr', label: 'IPv4 address', def: d('cidr'), placeholder: '10.0.0.10/24', check: N.cidr4Check },
    { k: 'gateway', label: 'IPv4 gateway', def: d('gateway'), check: (x, v) => (!N.isIp4(x) ? 'An IPv4 address.' : v.cidr ? undefined : 'Needs an IPv4 address too.') },
    { k: 'cidr6', label: 'IPv6 address', def: d('cidr6'), placeholder: 'fd00::10/64', check: N.cidr6Check },
    { k: 'gateway6', label: 'IPv6 gateway', def: d('gateway6'), check: (x, v) => (!N.isIp6(x) ? 'An IPv6 address.' : v.cidr6 ? undefined : 'Needs an IPv6 address too.') },
  ] : [];
  return [
    ...(own[type] ?? []), ...tail, ...addr,
    ...(N.hasAutostart(type) ? [{ k: 'autostart', label: 'Start at boot', type: 'check' as const, def: old ? (old.autostart ? '1' : '') : '1' }] : []),
    { k: 'comments', label: 'Note', type: 'textarea', def: d('comments') },
    { k: 'mtu', label: 'MTU', def: d('mtu'), placeholder: '1500', check: num(1280, 65520), more: true },
    ...(type.startsWith('OVS') ? [{ k: 'ovs_options', label: 'OVS options', def: d('ovs_options'), more: true, wide: true }] : []),
  ];
}

const LATER = 'Saved as a waiting change. Nothing happens on the node until you apply it.';

export function addIface(node: string, type: string, net: N.Iface[]) {
  const taken = net.map((i) => i.iface);
  const next = (p: string) => { for (let i = 0; ; i++) if (!taken.includes(p + i)) return p + i; };
  const def = type === 'bridge' || type === 'OVSBridge' ? next('vmbr') : /bond/i.test(type) ? next('bond') : '';
  openForm({
    title: `Add ${/^[aeiou]|^OVS/.test(N.TYPES[type]) ? 'an' : 'a'} ${type === 'vlan' || type.startsWith('OVS') ? N.TYPES[type] : inText(N.TYPES[type])} on ${node}`, ok: 'Add', intro: LATER,
    fields: [
      { k: 'iface', label: 'Name', def, req: true, wide: type === 'vlan', check: (x) => N.nameCheck(type, x, taken), help: type === 'vlan' ? 'eno1.50 is VLAN 50 on eno1. With vlan50 or another name you pick the interface below' : undefined },
      ...ifaceFields(type, (v) => v.iface ?? '', net),
    ],
    submit: async (v) => { await write('POST', `/nodes/${node}/network`, { iface: v.iface, ...N.ifaceParams(type, v.iface, v) }); },
  });
}

export function editIface(node: string, i: N.Iface, net: N.Iface[]) {
  const auto = [i.method === 'dhcp' ? 'IPv4' : '', ['dhcp', 'auto'].includes(i.method6) ? 'IPv6' : ''].filter(Boolean);
  openForm({
    title: `Edit ${i.iface} on ${node}`, ok: 'Save', intro: LATER,
    warn: auto.length ? `${i.iface} gets its ${auto.join(' and ')} address automatically now. Proxmox turns that off when it saves this form, so fill in a fixed address.` : undefined,
    fields: ifaceFields(i.type, () => i.iface, net, i),
    submit: async (v) => {
      const now = ((await get<N.Iface[]>(`/nodes/${node}/network`)) ?? []).find((x) => x.iface === i.iface);
      if (N.fingerprint(now) !== N.fingerprint(i)) throw new Error(`${i.iface} was changed by someone else meanwhile. Close this and open it again.`);
      await write('PUT', `/nodes/${node}/network/${encodeURIComponent(i.iface)}`, N.ifaceParams(i.type, i.iface, v, i));
    },
  });
}

export async function deleteIface(node: string, i: N.Iface, net: N.Iface[], guests: number) {
  const users = net.filter((o) => o.iface !== i.iface && N.under(o).includes(i.iface)).map((o) => o.iface);
  const facts: Fact[] = [
    ...(guests ? [{ k: 'w' as const, t: `${guests} guest${guests === 1 ? ' uses' : 's use'} it` }] : []),
    ...(users.length ? [{ k: 'w' as const, t: `Used by ${users.join(', ')}` }] : []),
    { t: 'Nothing happens on the node until you apply it' },
  ];
  const port = i.type === 'eth';
  if (!(await ask({ level: 'quick', danger: true, title: port ? `Clear the settings of ${i.iface}?` : `Delete ${i.iface}?`, body: port ? 'The port itself stays; its address and other settings go.' : undefined, facts, ok: port ? 'Clear' : 'Delete' }))) return;
  try { await write('DELETE', `/nodes/${node}/network/${encodeURIComponent(i.iface)}`); }
  catch (e) { await fail(`Couldn't delete ${i.iface}`, e); }
}

export async function revertNetwork(node: string) {
  if (!(await ask({ level: 'quick', danger: true, title: `Discard the waiting network changes on ${node}?`, body: 'The node keeps the network it is running now.', ok: 'Discard' }))) return;
  try { await write('DELETE', `/nodes/${node}/network`); } catch (e) { await fail('That failed', e); }
}

/** Apply the waiting changes: read them again, say what they could break, then wait for the node to come back. */
export async function applyNetwork(node: string, shown: string, guestsOn: (bridge: string) => number, busy: (b: boolean) => void) {
  const path = `/nodes/${node}/network`;
  try {
    const r = await getAll<N.Iface[]>(path);
    if ((r.changes ?? '') !== shown) { await ask({ level: 'block', title: 'The waiting changes are different now', body: 'Someone changed them since this page loaded. Look at them again, then apply.' }); return; }
    const { ips, clustered } = await nodeAddresses(node, r.data, shown);
    const { risky, facts } = N.applyRisk({ node, net: r.data, diff: shown, ips, clustered, guestsOn });
    if (!(await ask({
      level: risky ? 'typed' : 'quick', name: node, danger: risky, title: `Apply network changes on ${node}?`,
      body: risky ? `This could cut ${node} off from you and from its cluster.` : 'The node reloads its network now.', facts, ok: 'Apply',
    }))) return;
  } catch (e) { await fail('That failed', e); return; }
  busy(true);
  try {
    const upid = await write<string>('PUT', path);
    const st = await waitTask(node, upid, 60);
    if (st === 'timeout') await ask({ level: 'block', title: `No word from ${node} yet`, body: `It has been a minute and the result isn't known. Either the reload is still running, or the node can't be reached with its new settings. Check Tasks. If ${node} stays away, fix /etc/network/interfaces at its own screen and keyboard.` });
    else if (!taskOk(st)) await ask({ level: 'block', title: 'The network didn\'t reload cleanly', body: `${st}. The task's log in Tasks says more.` });
    else if (st.startsWith('WARNINGS')) await ask({ level: 'block', title: 'Applied, with warnings', body: 'The task\'s log in Tasks lists them.' });
  } catch (e) { await fail('Couldn\'t apply the changes', e); }
  busy(false);
}

// ---- DNS and time --------------------------------------------------------------------

export const editDns = (node: string, d: any) => openForm({
  title: `DNS of ${node}`, ok: 'Save', intro: 'Used by the node itself, and by containers that have no DNS of their own. Takes effect right away.',
  fields: [
    { k: 'search', label: 'Search domain', def: d?.search ?? '', req: true, wide: true, check: (x) => (/^[A-Za-z0-9_.-]+$/.test(x) ? undefined : 'One domain, like home.lan.') },
    { k: 'dns1', label: 'First server', def: d?.dns1 ?? '', req: true, check: ipCheck },
    { k: 'dns2', label: 'Second server', def: d?.dns2 ?? '', check: ipCheck },
    { k: 'dns3', label: 'Third server', def: d?.dns3 ?? '', check: ipCheck },
  ],
  submit: async (v) => { await write('PUT', `/nodes/${node}/dns`, Object.fromEntries(['search', 'dns1', 'dns2', 'dns3'].filter((k) => v[k].trim()).map((k) => [k, v[k].trim()]))); },
});

const zones = (now: string): Opt[] => {
  const all = (Intl as any).supportedValuesOf?.('timeZone') as string[] | undefined;
  return [...new Set(['UTC', now, ...(all ?? [])])].filter(Boolean).sort().map((z) => [z, z.replace(/_/g, ' ')]);
};
export const editTimezone = (node: string, now: string) => openForm({
  title: `Time zone of ${node}`, ok: 'Save', intro: 'Scheduled jobs such as backups follow the node\'s time zone, so they can run at a different moment afterwards.',
  fields: [{ k: 'timezone', label: 'Time zone', type: 'select', options: zones(now), def: now, wide: true }],
  submit: async (v) => { await write('PUT', `/nodes/${node}/time`, { timezone: v.timezone }); },
});

/** Save the hosts file. Returns whether it was saved. */
export async function saveHosts(node: string, data: string, digest: string | undefined, ip: string | undefined): Promise<boolean> {
  const facts = N.hostsProblems(data, node, ip);
  if (facts.length) {
    const bad = facts.some((f) => f.k === 'b');
    if (!(await ask({ level: bad ? 'typed' : 'quick', name: node, danger: bad, title: `Save the hosts file on ${node}?`, body: bad ? 'Proxmox services on this node can stop working with this file.' : undefined, facts, ok: 'Save' }))) return false;
  }
  try {
    await write('POST', `/nodes/${node}/hosts`, { data: data.endsWith('\n') ? data : data + '\n', ...(digest ? { digest } : {}) });
    return true;
  } catch (e) { await fail('Couldn\'t save the hosts file', e); return false; }
}

// ---- node firewall ---------------------------------------------------------------------

export type FwState = { rules: F.Rule[]; opts: any; cluster: any; clusterRules: F.Rule[] };
const fwBase = (node: string) => `/nodes/${node}/firewall`;
/** Are the node's rules in force now? Only when the cluster's firewall is on too. */
export const fwActive = (s: FwState) => !!s.cluster?.enable && s.opts?.enable !== 0;

/** Ask before a rule change that could lock people out. Throws nothing; false means don't. */
async function rulesOk(node: string, s: FwState, after: F.Rule[], ok: string): Promise<boolean> {
  const facts = F.lockout(s.rules, after, s.clusterRules);
  if (!facts.length) return true;
  const live = fwActive(s), bad = live && facts.some((f) => f.k === 'b');
  if (after.some((r) => r.type === 'group' && r.enable)) facts.push({ t: 'Security group rules weren\'t checked' });
  facts.push(live ? { t: 'Open connections stay up, so test with a new one before you close this page' } : { t: 'The firewall is off for now, so this counts once it is turned on' });
  return ask({ level: bad ? 'typed' : 'quick', name: node, danger: bad, title: `This could lock you out of ${node}`, facts, ok });
}
/** Rules are addressed by position, so make sure they are still the ones on screen. */
async function unchanged(node: string, s: FwState) {
  const now = (await get<F.Rule[]>(fwBase(node) + '/rules')) ?? [];
  if (!F.sameRules(now, s.rules)) throw new Error('The rules changed meanwhile. Close this and look at them again.');
}
const fromForm = (v: Vals, pos: number, r: Partial<F.Rule> = {}): F.Rule => ({ ...r, pos, type: v.type, action: v.action, macro: v.macro, proto: v.macro ? '' : v.proto, dport: v.macro ? '' : v.dport, 'icmp-type': v['icmp-type'], sport: v.macro ? '' : v.sport, iface: v.iface, log: v.log, source: v.source, dest: v.dest, comment: v.comment, enable: v.enable ? 1 : 0 });
const NOT_SAVED = 'Not saved.';

/** Add a rule, empty or as a copy of `from`. */
export const addNodeRule = (node: string, s: FwState, from?: F.Rule) => addFwRule(fwBase(node), node, async (v) => {
  await unchanged(node, s);
  // Proxmox puts a new rule at the top.
  if (!(await rulesOk(node, s, [fromForm(v, -1), ...s.rules], 'Add rule'))) throw new Error(NOT_SAVED);
}, from);
export const editNodeRule = (node: string, s: FwState, r: F.Rule) => editFwRule(fwBase(node), r, async (v) => {
  await unchanged(node, s);
  if (!(await rulesOk(node, s, s.rules.map((x) => (x.pos === r.pos ? fromForm(v, r.pos, r) : x)), 'Save'))) throw new Error(NOT_SAVED);
});

async function change(node: string, s: FwState, after: F.Rule[], ok: string, run: () => Promise<unknown>) {
  try {
    await unchanged(node, s);
    if (await rulesOk(node, s, after, ok)) await run();
  } catch (e) { await fail('That didn\'t work', e); }
}
export const toggleNodeRule = (node: string, s: FwState, r: F.Rule) => {
  const enable = r.enable ? 0 : 1;
  return change(node, s, s.rules.map((x) => (x.pos === r.pos ? { ...x, enable } : x)), enable ? 'Turn on' : 'Turn off', () => write('PUT', `${fwBase(node)}/rules/${r.pos}`, { enable }));
};
export const moveNodeRule = (node: string, s: FwState, r: F.Rule, by: number) => {
  const m = F.moveRule(s.rules, r.pos, by);
  return m ? change(node, s, m.rules, 'Move rule', () => write('PUT', `${fwBase(node)}/rules/${r.pos}`, { moveto: m.moveto })) : undefined;
};
export async function deleteNodeRule(node: string, s: FwState, r: F.Rule) {
  if (!(await ask({ level: 'quick', danger: true, title: `Delete rule ${r.pos}${r.comment ? ` (${r.comment})` : ''}?`, body: 'This can\'t be undone.', ok: 'Delete' }))) return;
  await change(node, s, s.rules.filter((x) => x.pos !== r.pos), 'Delete', () => write('DELETE', `${fwBase(node)}/rules/${r.pos}`));
}

export async function setNodeFirewall(node: string, s: FwState, on: boolean) {
  const cl = !!s.cluster?.enable, block = (s.cluster?.policy_in ?? 'DROP') !== 'ACCEPT';
  const facts: Fact[] = [];
  if (on) {
    facts.push(...F.lockout([], s.rules, s.clusterRules));
    if (block) facts.push({ k: 'w', t: 'Incoming traffic without a rule is blocked. Without rules, only the node\'s own network and the “management” IP set reach the web interface and SSH' });
  } else facts.push({ k: 'w', t: `Anyone who can reach ${node} on the network can then reach all its open ports` });
  if (!cl) facts.push({ t: 'The cluster firewall is off, so this changes nothing until that is turned on' });
  const hard = on && cl && (block || facts.some((f) => f.k === 'b'));
  if (!(await ask({ level: hard ? 'typed' : 'quick', name: node, danger: !on || hard, title: `Turn ${on ? 'on' : 'off'} the firewall of ${node}?`, body: on ? 'Applies the cluster\'s and the node\'s rules to the node itself.' : 'Guests keep their own firewall.', facts, ok: on ? 'Turn on' : 'Turn off' }))) return;
  try { await write('PUT', fwBase(node) + '/options', { enable: on ? 1 : 0 }); } catch (e) { await fail('That failed', e); }
}

export const editNodeFwOptions = (node: string, cfg: any) => optionsForm(`Firewall options of ${node}`, F.NODE_OPTS, cfg, async (p) => {
  if (p.nftables !== undefined || String(p.delete ?? '').split(',').includes('nftables')) {
    if (!(await ask({ level: 'typed', name: node, danger: true, title: `Switch the firewall program on ${node}?`, body: 'The node\'s and its guests\' rules are loaded again by the other program.', facts: [{ k: 'w', t: 'Keep a shell on the node open until you have checked that you can still connect' }, { t: 'Running guests may need a restart to move over' }], ok: 'Switch' }))) throw new Error(NOT_SAVED);
  }
  await write('PUT', fwBase(node) + '/options', { ...p, ...(cfg?.digest ? { digest: cfg.digest } : {}) });
});
