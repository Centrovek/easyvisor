// Forms and deletes for security groups, aliases, IP sets, and the rules that
// insert a security group. Plain rules are in creators.ts and editors.ts.
import { opt, write } from './api';
import { ask } from './confirm.svelte';
import { allGuests, nodes } from './cluster.svelte';
import { openForm, clean, type Field, type Opt } from './form.svelte';
import { act, remove, num } from './editors';
import { guardForm, guardOptions } from './fwguard';
import { optParams, optValue, type FwOpt } from './nodefw';
import { CLUSTER_OPTS, GUEST_OPTS, splitRate, joinRate } from './fwoptions';
import { CLUSTER_FW, groupBase, isGuestFw, rulesPath, loadRefs, ifaceField, LOG_LEVELS, addrFields, addrValue, nameCheck, readPlaces, usesOf, type Target } from './firewall';

const enc = encodeURIComponent;
const note = (def = ''): Field => ({ k: 'comment', label: 'Note', def, wide: true });
const list = (x: string[], max = 8) => (x.length > max ? `${x.slice(0, max).join(', ')} and ${x.length - max} more` : x.join(', '));

// ---- what uses it -----------------------------------------------------------------

/** Every firewall that has rules: the cluster, security groups, virtual networks, nodes and guests. */
async function everywhere() {
  const [g, v] = await Promise.all([opt<any[]>(CLUSTER_FW + '/groups'), opt<any[]>('/cluster/sdn/vnets')]);
  const groups = g ?? [];
  return [
    { label: 'the cluster rules', base: CLUSTER_FW },
    ...groups.map((g) => ({ label: `security group ${g.group}`, base: groupBase(g.group) })),
    ...(v ?? []).map((x) => ({ label: `virtual network ${x.vnet}`, base: `/cluster/sdn/vnets/${x.vnet}/firewall` })),
    ...nodes().map((n) => ({ label: `node ${n.node}`, base: `/nodes/${n.node}/firewall`, node: n.node! })),
    ...allGuests().map((g) => ({ label: `${g.name ?? g.vmid} (${g.vmid})`, base: `/nodes/${g.node}/${g.type}/${g.vmid}/firewall`, vmid: g.vmid! })),
  ];
}
export const scanAll = async (withSets = false) => readPlaces(await everywhere(), withSets);
/** What uses this group, alias or IP set now, and what couldn't be checked. */
async function findUses(t: Target) {
  const { places, missed } = isGuestFw(t.base) ? await readPlaces([{ label: "this guest's rules", base: t.base }], t.kind === 'alias') : await scanAll(t.kind === 'alias');
  return { uses: usesOf(places, t), missed };
}
const missedText = (m: string[]) => (m.length ? ` Couldn't check ${list(m)}.` : '');

/** Delete a group, alias or IP set, first saying what still uses it. */
async function removeNamed(t: Target, what: string, path: string, extra = '', before?: () => Promise<unknown>) {
  const { uses, missed } = await findUses(t);
  const body = `${extra}${uses.length ? `Still used by ${list(uses)}. Rules that use it stop working.` : missed.length ? '' : 'Nothing uses it.'}${missedText(missed)}`.trim();
  if (!before) return remove({ what, name: t.name, path, typed: uses.length > 0, body });
  if (!(await ask({ level: uses.length ? 'typed' : 'quick', title: `Delete ${what} ${t.name}?`, body, name: t.name, ok: 'Delete', danger: true }))) return false;
  await act(`Delete ${t.name}?`, async () => { await before(); await write('DELETE', path); }, false);
}
/** After a rename, say so if anything still uses the old name. */
async function checkOldName(t: Target) {
  const { uses, missed } = await findUses(t);
  if (uses.length) ask({ level: 'block', title: `${t.name} was renamed, but its old name is still used`, body: `By ${list(uses)}. Change those to the new name, or they stop working.${missedText(missed)}` });
}

// ---- security groups ----------------------------------------------------------------

export const addGroup = () => openForm({
  title: 'Add a security group', intro: 'A named list of rules. Add the group to any guest, node or the cluster, and change it in one place.',
  fields: [{ k: 'group', label: 'Name', req: true, check: nameCheck(18), placeholder: 'e.g. webserver' }, note()],
  submit: async (v) => { await write('POST', CLUSTER_FW + '/groups', clean({ group: v.group, comment: v.comment })); },
});
export const editGroup = (g: any) => openForm({
  title: `Edit security group ${g.group}`, ok: 'Save',
  fields: [{ k: 'group', label: 'Name', req: true, def: g.group, check: nameCheck(18) }, note(g.comment)],
  submit: async (v) => {
    await write('POST', CLUSTER_FW + '/groups', { group: v.group, rename: g.group, comment: v.comment });
    if (v.group !== g.group) checkOldName({ kind: 'group', name: g.group, base: CLUSTER_FW });
  },
});
/** Proxmox only deletes an empty group, so its rules go first, last one first. */
export const delGroup = (g: any, count: number) => removeNamed({ kind: 'group', name: g.group, base: CLUSTER_FW }, 'security group', groupBase(g.group),
  count ? `Its ${count === 1 ? 'rule goes' : `${count} rules go`} too. ` : '',
  async () => {
    const rules = (await opt<any[]>(groupBase(g.group))) ?? [];
    for (const r of [...rules].sort((a, b) => b.pos - a.pos)) await write('DELETE', `${groupBase(g.group)}/${r.pos}`);
  });

// ---- a rule that inserts a security group ----------------------------------------------

async function groupRuleForm(base: string, title: string, r?: any) {
  const [groups, iface] = await Promise.all([opt<any[]>(CLUSTER_FW + '/groups'), ifaceField(base, r?.iface)]);
  const names: Opt[] = (groups ?? []).map((g) => [g.group, g.comment ? `${g.group} · ${g.comment}` : g.group]);
  if (r && !names.some(([x]) => x === r.action)) names.push([r.action, `${r.action} (not found)`]);
  openForm({
    title, ok: r ? 'Save' : 'Add group',
    intro: names.length ? 'The rules in the group apply here. Changing the group changes them everywhere it is used.' : 'There are no security groups yet. Add one on the Datacenter Firewall page first.',
    fields: [
      { k: 'action', label: 'Security group', type: 'select', req: true, def: r?.action ?? names[0]?.[0] ?? '', options: names },
      ...iface, note(r?.comment),
      { k: 'enable', label: 'On', type: 'check', def: !r || r.enable ? '1' : '' },
    ],
    submit: async (v) => {
      await guardForm(base, r, { type: 'group', action: v.action, iface: v.iface, comment: v.comment, enable: v.enable ? 1 : 0 });
      const p = clean({ type: 'group', action: v.action, iface: v.iface, comment: v.comment, enable: v.enable ? 1 : 0 });
      if (!r) await write('POST', rulesPath(base), p);
      else await write('PUT', `${rulesPath(base)}/${r.pos}`, { ...p, ...clean({ delete: ['iface', 'comment'].filter((k) => !v[k] && r[k]).join(',') }) });
    },
  });
}
/** Insert a security group into the cluster's, a node's or a guest's rules. */
export const addGroupRule = (base: string, where: string) => groupRuleForm(base, `Use a security group · ${where}`);
export const editGroupRule = (base: string, r: any) => groupRuleForm(base, `Edit rule ${r.pos}`, r);

// ---- aliases ----------------------------------------------------------------------------

const cidr = (x: string) => (/^[0-9a-f:.]+(\/\d+)?$/i.test(x.trim()) ? undefined : 'One IP address or network, like 192.0.2.10 or 192.0.2.0/24.');
export const addAlias = (base: string, where: string) => openForm({
  title: `Add an alias · ${where}`, intro: 'A name for one address or network, to use in rules.',
  fields: [{ k: 'name', label: 'Name', req: true, check: nameCheck(64) }, { k: 'cidr', label: 'Address or network', req: true, placeholder: '192.0.2.10', check: cidr }, note()],
  submit: async (v) => { await write('POST', base + '/aliases', clean({ name: v.name, cidr: v.cidr.trim(), comment: v.comment })); },
});
export const editAlias = (base: string, a: any) => openForm({
  title: `Edit alias ${a.name}`, ok: 'Save',
  fields: [{ k: 'name', label: 'Name', req: true, def: a.name, check: nameCheck(64) }, { k: 'cidr', label: 'Address or network', req: true, def: a.cidr, check: cidr }, note(a.comment)],
  submit: async (v) => {
    const renamed = v.name !== a.name;
    await write('PUT', `${base}/aliases/${enc(a.name)}`, { cidr: v.cidr.trim(), comment: v.comment, ...(renamed ? { rename: v.name } : {}) });
    if (v.name.toLowerCase() !== a.name.toLowerCase()) checkOldName({ kind: 'alias', name: a.name, base });
  },
});
export const delAlias = (base: string, a: any) => removeNamed({ kind: 'alias', name: a.name, base }, 'alias', `${base}/aliases/${enc(a.name)}`);

// ---- IP sets -------------------------------------------------------------------------------

const setHelp = (base: string) => (isGuestFw(base) ? 'ipfilter-net0 limits which addresses net0 may use' : 'blacklist blocks its addresses everywhere; management may always reach the nodes');
export const addIpset = (base: string, where: string) => openForm({
  title: `Add an IP set · ${where}`, intro: 'A named list of addresses and networks, to use in rules. Add the addresses afterwards.',
  fields: [{ k: 'name', label: 'Name', req: true, check: nameCheck(64), help: `Special names: ${setHelp(base)}.`, wide: true }, note()],
  submit: async (v) => { await write('POST', base + '/ipset', clean({ name: v.name, comment: v.comment })); },
});
export const editIpset = (base: string, s: any) => openForm({
  title: `Edit IP set ${s.name}`, ok: 'Save',
  fields: [{ k: 'name', label: 'Name', req: true, def: s.name, check: nameCheck(64) }, note(s.comment)],
  submit: async (v) => {
    await write('POST', base + '/ipset', { name: v.name, rename: s.name, comment: v.comment });
    if (v.name.toLowerCase() !== s.name.toLowerCase()) checkOldName({ kind: 'ipset', name: s.name, base });
  },
});
export const delIpset = (base: string, s: any, count: number) => removeNamed({ kind: 'ipset', name: s.name, base }, 'IP set', `${base}/ipset/${enc(s.name)}${count ? '?force=1' : ''}`,
  count ? `Its ${count === 1 ? 'address goes' : `${count} addresses go`} too. ` : '');

const NOMATCH = 'Leave this address out, even if a network in the set covers it';
// the member's own path ends in its address, slash included: .../ipset/lan/192.0.2.0/24
const memberPath = (base: string, set: string, m: any) => `${base}/ipset/${enc(set)}/${m.cidr}`;
export const addMember = async (base: string, set: string) => {
  const refs = (await loadRefs(base)).filter((r) => r.type === 'alias');
  openForm({
    title: `Add to IP set ${set}`, ok: 'Add',
    fields: [...addrFields('cidr', 'What', '', refs), note(), { k: 'nomatch', label: NOMATCH, type: 'check' }],
    submit: async (v) => { await write('POST', `${base}/ipset/${enc(set)}`, clean({ cidr: addrValue(v, 'cidr'), comment: v.comment, nomatch: v.nomatch ? 1 : '' })); },
  });
};
export const editMember = (base: string, set: string, m: any) => openForm({
  title: `Edit ${m.cidr} in ${set}`, ok: 'Save',
  fields: [note(m.comment), { k: 'nomatch', label: NOMATCH, type: 'check', def: m.nomatch ? '1' : '' }],
  submit: async (v) => { await write('PUT', memberPath(base, set, m), { comment: v.comment, nomatch: v.nomatch ? 1 : 0 }); },
});
export const delMember = (base: string, set: string, m: any) => remove({ what: '', name: `${m.cidr} from ${set}`, path: memberPath(base, set, m), body: 'Rules using this set stop covering it right away.' });

// ---- options ---------------------------------------------------------------------------------

/** A form for a firewall's options. `save` gets only what changed; it may stop the save by throwing. */
export const optionsForm = (title: string, opts: FwOpt[], cfg: any, save: (p: Record<string, string | number>) => Promise<unknown>, intro?: string) => openForm({
  title, intro, ok: 'Save',
  fields: opts.map((o): Field => {
    const now = optValue(o, cfg).value;
    const f = { k: o.k, label: o.label, help: o.help, more: o.more };
    if (o.kind === 'bool') return { ...f, type: 'check', def: now === '1' ? '1' : '' };
    if (o.kind === 'level') return { ...f, type: 'select', def: now, options: LOG_LEVELS };
    if (o.kind === 'choice') return { ...f, type: 'select', def: now, options: o.choices ?? [] };
    return { ...f, def: now, check: o.check ?? (o.kind === 'num' ? num(o.min ?? 1, o.max ?? 1e9) : undefined) };
  }),
  submit: async (v) => {
    // The form leaves out nothing here, so a missing value can't be mistaken for "off".
    const p = optParams(cfg, v, opts);
    if (Object.keys(p).length) await save(p);
  },
});
const digest = (cfg: any): Record<string, string> => (cfg?.digest ? { digest: cfg.digest } : {});
export const editClusterFwOptions = (cfg: any) => optionsForm('Firewall options of the cluster', CLUSTER_OPTS, splitRate(cfg), async (x) => {
  const p = joinRate(cfg, x);
  await guardOptions(p);
  await write('PUT', CLUSTER_FW + '/options', { ...p, ...digest(cfg) });
}, 'The defaults decide what happens to a node\'s traffic when no rule matches. Guests have their own.');
export const editGuestFwOptions = (base: string, where: string, cfg: any) => optionsForm(`Firewall options of ${where}`, GUEST_OPTS, cfg, (p) => write('PUT', base + '/options', { ...p, ...digest(cfg) }));
