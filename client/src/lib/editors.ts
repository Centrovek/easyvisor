// Edit and delete actions. Deletes go through the one confirm dialog (quick,
// or typed for things that are hard to get back); edits reuse the form dialog
// with the current values filled in.
import { notesOf, pickedOf, withPicked } from './guestpicture';
import { opt, write, type Params } from './api';
import { dropWaiting } from './pending';
import { ask } from './confirm.svelte';
import { allGuests, guests, nodes } from './cluster.svelte';
import { openForm, clean, type Field, type Opt, type Vals } from './form.svelte';
import { rulesPath, CLUSTER_FW } from './firewall';
import { ruleFields, ruleValues, ruleParams } from './fwrules';
import { guardForm, guardSwitch, changeRules } from './fwguard';
import { moveRule, type Rule } from './nodefw';
import { editGroupRule } from './firewallforms';
import { BACKUP_MODES } from './backupmodes';
import { covers, runParams, what } from './backupjobs';
import { KEEP, readKeep, writeKeep } from './storagetypes';

export const num = (min: number, max = 1e9) => (x: string) => (/^\d+$/.test(x) && +x >= min && +x <= max ? undefined : `A whole number from ${min}${max < 1e9 ? ` to ${max}` : ''}.`);
const flash = (m: string) => { ask({ level: 'block', title: 'That didn\'t work', body: m.length > 500 ? m.slice(0, 500) + '…' : m }); };

/** Delete something after asking. `typed` makes the person type its name. Returns whether it was deleted. */
export async function remove(o: { what: string; name: string; path: string; typed?: boolean; body?: string; params?: Params | (() => Promise<Params>); method?: 'DELETE' | 'PUT'; after?: () => Promise<unknown> }) {
  const ok = await ask({ level: o.typed ? 'typed' : 'quick', title: `Delete ${o.what ? o.what + ' ' : ''}${o.name}?`, body: o.body ?? "This can't be undone.", name: o.name, ok: 'Delete', danger: true });
  if (!ok) return false;
  try {
    await write(o.method ?? 'DELETE', o.path, typeof o.params === 'function' ? await o.params() : o.params);
    await o.after?.();
    return true;
  } catch (e) {
    flash(`Couldn't delete ${o.name}: ${e instanceof Error ? e.message : e}`);
    return false;
  }
}

/** Run a one-off action with a quick confirm (or none), showing an error if it fails. */
export async function act(title: string, f: () => Promise<unknown>, confirm = true, body?: string, ok = 'Yes') {
  if (confirm && !(await ask({ level: 'quick', title, body, ok }))) return;
  try { await f(); } catch (e) { flash(`${title.replace(/\?$/, '')} failed: ${e instanceof Error ? e.message : e}`); }
}

// ---- users ----------------------------------------------------------------------

export const setPassword = (userid: string) => openForm({
  title: `New password for ${userid}`, ok: 'Set password',
  intro: userid.endsWith('@pam') ? 'This changes the Linux password of this user on the nodes.' : undefined,
  fields: [{ k: 'password', label: 'Password', type: 'password', req: true, check: (x) => (x.length >= 8 ? undefined : 'At least 8 characters.') },
    { k: 'again', label: 'Again', type: 'password', req: true, check: (x, v) => (x === v.password ? undefined : "Doesn't match.") },
    { k: 'mine', label: 'Your own password now', type: 'password', wide: true, help: 'Proxmox asks for it, except when root changes the password of someone else' }],
  submit: async (v) => { await write('PUT', '/access/password', clean({ userid, password: v.password, 'confirmation-password': v.mine })); },
});
export const delUser = (userid: string) => remove({ what: 'user', name: userid, path: `/access/users/${encodeURIComponent(userid)}`, typed: true, body: 'Their API tokens and permissions go too.' });
export const delGroup = (g: string) => remove({ what: 'group', name: g, path: `/access/groups/${encodeURIComponent(g)}` });
export const delToken = (userid: string, tokenid: string) => remove({ what: 'API token', name: `${userid}!${tokenid}`, path: `/access/users/${encodeURIComponent(userid)}/token/${encodeURIComponent(tokenid)}`, body: 'Apps using it stop working.' });
export const delAcl = (a: any) => remove({ what: 'permission', name: `${a.ugid} · ${a.roleid} on ${a.path}`, path: '/access/acl', method: 'PUT', params: { path: a.path, roles: a.roleid, [a.type === 'group' ? 'groups' : a.type === 'token' ? 'tokens' : 'users']: a.ugid, delete: 1 }, body: 'They lose this access right away.' });

// ---- pools ------------------------------------------------------------------------

export const delPool = (p: any) => remove({ what: 'pool', name: p.poolid, path: `/pools?poolid=${encodeURIComponent(p.poolid)}`, body: 'The guests and storage in it stay; only the grouping and its permissions go. Proxmox refuses while it still has members.' });
export const removeTag = async (tag: string) => {
  const gs = guests().filter((g) => String(g.tags ?? '').split(/[;, ]/).includes(tag));
  if (!(await ask({ level: 'quick', title: `Remove the tag ${tag}?`, body: `From ${gs.length} guest${gs.length === 1 ? '' : 's'}: ${gs.map((g) => g.name).join(', ')}.`, ok: 'Remove' }))) return;
  const failed: string[] = [];
  for (const g of gs) {
    // read again: another tag may have been taken off it a moment ago
    const now = await opt<any>(`/nodes/${g.node}/${g.type}/${g.vmid}/config`);
    if (!now) { failed.push(`${g.name ?? g.vmid}: couldn't be read`); continue; }
    const left = String(now.tags ?? '').split(/[;, ]/).filter((t) => t && t !== tag).join(';');
    // Proxmox refuses a setting that is both set and deleted
    try { await write('PUT', `/nodes/${g.node}/${g.type}/${g.vmid}/config`, left ? { tags: left } : { delete: 'tags' }); }
    catch (e) { failed.push(`${g.name ?? g.vmid}: ${e instanceof Error ? e.message : e}`); }
  }
  if (failed.length) flash(`Couldn't remove the tag from ${failed.join('; ')}`);
};

// ---- firewall rules ---------------------------------------------------------------

export const editFwRule = async (base: string, r: any, before?: (v: Vals) => Promise<void>) => {
  if (r.type === 'group') return editGroupRule(base, r);
  const fields = await ruleFields(base, r);
  openForm({
    title: `Edit rule ${r.pos}`, ok: 'Save', fields,
    submit: async (v) => {
      const x = ruleValues(v);
      await (before ? before(x) : guardForm(base, r, x));
      await write('PUT', `${rulesPath(base)}/${r.pos}`, ruleParams(x, true));
    },
  });
};
export const toggleFwRule = (base: string, rules: Rule[], r: Rule) => {
  const enable = r.enable ? 0 : 1;
  return act('Changing the rule', () => changeRules(base, rules, rules.map((x) => (x.pos === r.pos ? { ...x, enable } : x)), enable ? 'Turn on' : 'Turn off', () => write('PUT', `${rulesPath(base)}/${r.pos}`, { enable })), false);
};
export const moveFwRule = (base: string, rules: Rule[], r: Rule, by: number) => {
  const m = moveRule(rules, r.pos, by);
  return m ? act('Moving the rule', () => changeRules(base, rules, m.rules, 'Move rule', () => write('PUT', `${rulesPath(base)}/${r.pos}`, { moveto: m.moveto })), false) : undefined;
};
export const delFwRule = async (base: string, rules: Rule[], r: Rule) => {
  if (!(await ask({ level: 'quick', danger: true, title: `Delete firewall rule ${r.pos}${r.comment ? ` (${r.comment})` : ''}?`, body: "This can't be undone.", ok: 'Delete' }))) return;
  await act('Deleting the rule', () => changeRules(base, rules, rules.filter((x) => x.pos !== r.pos), 'Delete', () => write('DELETE', `${rulesPath(base)}/${r.pos}`)), false);
};
/** Several rules at once. They are addressed by position, so the last one goes first and the others keep theirs. */
export const delFwRules = async (base: string, rules: Rule[], some: Rule[]) => {
  const pos = some.map((r) => r.pos).sort((a, b) => b - a);
  if (!(await ask({ level: 'quick', danger: true, title: pos.length === 1 ? `Delete rule ${pos[0]}?` : `Delete ${pos.length} firewall rules?`, body: "This can't be undone.", facts: some.map((r) => ({ t: `Rule ${r.pos}${r.comment ? ` (${r.comment})` : ''}` })), ok: 'Delete' }))) return;
  await act('Deleting the rules', () => changeRules(base, rules, rules.filter((x) => !pos.includes(x.pos)), 'Delete', async () => { for (const p of pos) await write('DELETE', `${rulesPath(base)}/${p}`); }), false);
};
export const switchFwRules = (base: string, rules: Rule[], some: Rule[], enable: 0 | 1) => {
  const pos = some.filter((r) => Number(!!r.enable) !== enable).map((r) => r.pos);
  return act('Changing the rules', () => changeRules(base, rules, rules.map((x) => (pos.includes(x.pos) ? { ...x, enable } : x)), enable ? 'Turn on' : 'Turn off', async () => { for (const p of pos) await write('PUT', `${rulesPath(base)}/${p}`, { enable }); }), false);
};
/** Turn the cluster's or a guest's firewall on or off. The cluster's first checks who would be locked out of the nodes. */
export const setFirewall = async (base: string, on: boolean, what: string, opts?: any) => {
  const set = () => write('PUT', `${base}/options`, { enable: on ? 1 : 0 });
  if (base === CLUSTER_FW) return act('Changing the firewall', async () => { if (await guardSwitch(on)) await set(); }, false);
  const pol = (opts?.policy_in ?? 'DROP') === 'ACCEPT' ? 'allowed' : 'blocked';
  return act(on ? `Turn on the firewall for ${what}?` : `Turn off the firewall for ${what}?`, set, true,
    on ? `Incoming traffic that no rule matches is then ${pol}. It covers the network cards that have their firewall switched on.` : 'Nothing is filtered until you turn it back on.');
};

// ---- backups --------------------------------------------------------------------

export const editBackupJob = (j: any) => {
  const was = what(j), keep = readKeep(j['prune-backups']);
  return openForm({
    title: 'Edit backup schedule', ok: 'Save',
    fields: [
      { k: 'enabled', label: 'On', type: 'check', def: j.enabled === 0 ? '' : '1' },
      { k: 'which', label: 'Back up', type: 'select', def: was, options: [['all', j.exclude ? `every guest except ${j.exclude}` : 'every guest'], ['some', 'chosen guests'], ...(was === 'pool' ? [['pool', `the pool ${j.pool}`] as Opt] : [])] },
      { k: 'vmid', label: 'Guest IDs', def: j.vmid ?? '', show: (v) => v.which === 'some', req: true },
      { k: 'storage', label: 'To', def: j.storage ?? '' },
      { k: 'schedule', label: 'When', def: j.schedule ?? '', help: 'Like daily 02:00, sun 03:00, mon..fri 22:00' },
      ...KEEP.map(([k, label], i): Field => ({ k, label, unit: 'backups', def: keep[k], check: num(1, 999), more: i > 0 && !keep[k], help: i ? undefined : 'Older ones are deleted after each run. All keep fields empty: as the storage says' })),
      { k: 'mode', label: 'Mode', type: 'select', def: j.mode ?? 'snapshot', options: BACKUP_MODES },
      { k: 'comment', label: 'Note', def: j.comment ?? '' },
    ],
    submit: async (v) => {
      const now = writeKeep(v), same = now === writeKeep(keep);
      // what belonged to the other ways of choosing guests, and what was emptied
      const gone = [v.which !== 'some' && 'vmid', v.which !== 'all' && 'exclude', v.which !== 'pool' && 'pool', !v.comment && 'comment', !same && !now && 'prune-backups'].filter((k): k is string => !!k && !!j[k]);
      await write('PUT', `/cluster/backup/${encodeURIComponent(j.id)}`, clean({ enabled: v.enabled ? 1 : 0, all: v.which === 'pool' ? undefined : v.which === 'all' ? 1 : 0, pool: v.which === 'pool' ? j.pool : '', vmid: v.which === 'some' ? v.vmid.replace(/\s/g, '') : '',
        storage: v.storage, schedule: v.schedule, mode: v.mode, 'prune-backups': same ? '' : now, comment: v.comment, delete: gone.join(',') }));
    },
  });
};
export const toggleBackupJob = (j: any) => act('', () => write('PUT', `/cluster/backup/${encodeURIComponent(j.id)}`, { enabled: j.enabled === 0 ? 1 : 0 }), false);
export const delBackupJob = (j: any) => remove({ what: 'backup schedule', name: j.comment || j.schedule, path: `/cluster/backup/${encodeURIComponent(j.id)}`, body: 'Backups already made stay.' });
/** Run a backup job now, with its own settings, on each node that has guests it covers. */
export const runBackupJob = (j: any) => act(`Run backup "${j.comment || j.schedule}" now?`, async () => {
  const by = new Map<string, string[]>();
  for (const g of allGuests()) if (covers(j, g)) by.set(g.node!, [...(by.get(g.node!) ?? []), String(g.vmid)]);
  if (!by.size) throw new Error('no guest you can see is covered by this schedule.');
  for (const [n, vs] of by) await write('POST', `/nodes/${n}/vzdump`, runParams(j, vs));
});

// ---- HA ------------------------------------------------------------------------

export const editHa = (r: any) => openForm({
  title: `Edit HA for ${r.sid}`, ok: 'Save',
  fields: [
    { k: 'state', label: 'Keep it', type: 'select', def: r.state ?? 'started', options: [['started', 'running'], ['stopped', 'stopped'], ['disabled', 'off (stopped, not moved)'], ['ignored', 'as it is (HA watches only)']] },
    { k: 'max_restart', label: 'Restarts on the same node first', def: String(r.max_restart ?? 1), check: num(0, 10) },
    { k: 'max_relocate', label: 'Moves to another node', def: String(r.max_relocate ?? 1), check: num(0, 10) },
    { k: 'comment', label: 'Note', def: r.comment ?? '', wide: true },
    { k: 'failback', label: 'Move back when its preferred node returns', type: 'check', def: +(r.failback ?? 1) ? '1' : '', more: true },
  ],
  submit: async (v) => { await write('PUT', `/cluster/ha/resources/${encodeURIComponent(r.sid)}`, clean({ state: v.state, max_restart: v.max_restart, max_relocate: v.max_relocate, comment: v.comment, failback: +!!v.failback === +(r.failback ?? 1) ? undefined : v.failback ? 1 : 0, delete: v.comment || !r.comment ? '' : 'comment' })); },
});
export const delHa = (r: any, name: string) => remove({ what: 'HA protection for', name, path: `/cluster/ha/resources/${encodeURIComponent(r.sid)}`, body: 'The guest keeps running; it just won\'t be restarted elsewhere if its node fails.' });
export const delHaRule = (r: any) => remove({ what: 'HA rule', name: r.rule, path: `/cluster/ha/rules/${encodeURIComponent(r.rule)}` });

// ---- notifications, mappings, CPU models, metrics, replication ------------------

export const testTarget = (name: string) => act(`Send a test notification to ${name}?`, () => write('POST', `/cluster/notifications/targets/${encodeURIComponent(name)}/test`));
export const delTarget = (t: any) => remove({ what: 'destination', name: t.name, path: `/cluster/notifications/endpoints/${t.type}/${encodeURIComponent(t.name)}`, body: 'Proxmox refuses while a rule still sends to it.' });
export const toggleMatcher = (m: any) => act('', () => write('PUT', `/cluster/notifications/matchers/${encodeURIComponent(m.name)}`, { disable: m.disable ? 0 : 1 }), false);
export const delMatcher = (m: any) => remove({ what: 'notification rule', name: m.name, path: `/cluster/notifications/matchers/${encodeURIComponent(m.name)}` });
export const delMapping = (m: any) => remove({ what: 'mapping', name: m.id, path: `/cluster/mapping/${String(m.type).toLowerCase() === 'folder' ? 'dir' : String(m.type).toLowerCase()}/${encodeURIComponent(m.id)}`, body: m.users?.length ? `Still used by ${m.users.join(', ')}; they won't start until it's replaced.` : undefined, typed: !!m.users?.length });
export const delCpuModel = (m: any) => remove({ what: 'CPU model', name: m.cputype, path: `/cluster/qemu/custom-cpu-models/${encodeURIComponent(m.cputype)}`, body: 'VMs using it won\'t start until they use another CPU type.' });
export const toggleMetric = (m: any) => act('', () => write('PUT', `/cluster/metrics/server/${encodeURIComponent(m.id ?? m.name)}`, { disable: m.disable ? 0 : 1, server: m.server, port: m.port }), false);
export const delMetric = (m: any) => remove({ what: 'stats server', name: m.id ?? m.name, path: `/cluster/metrics/server/${encodeURIComponent(m.id ?? m.name)}` });
export const delRepl = (j: any, name: string) => remove({ what: 'replication of', name, path: `/cluster/replication/${encodeURIComponent(j.id)}`, body: 'The copy on the other node is removed too.' });

// ---- storage ----------------------------------------------------------------------

export const delStorage = (c: any) => remove({ what: 'storage', name: c.storage, path: `/storage/${encodeURIComponent(c.storage)}`, typed: true, body: 'Only the storage entry is removed; the data on it stays where it is. Guests with disks there stop working.' });

// ---- guests -----------------------------------------------------------------------

export type G = { type: string; node: string; vmid: number; name?: string };
const gpath = (g: G) => `/nodes/${g.node}/${g.type}/${g.vmid}/config`;
const settle = async (g: G, p: Record<string, string | number>) => (g.type === 'lxc' && p.delete ? dropWaiting(p, await opt<any[]>(`/nodes/${g.node}/lxc/${g.vmid}/pending`)) : p);
export const putCfg = async (g: G, p: Record<string, string | number>) => { const r = await write(g.type === 'lxc' ? 'PUT' : 'POST', gpath(g), await settle(g, p)); return typeof r === 'string' ? { node: g.node, upid: r } : undefined; };

export const editNotes = (g: G, cfg: any) => openForm({
  title: `Notes for ${g.name ?? g.vmid}`, ok: 'Save',
  fields: [{ k: 'description', label: 'Notes (Markdown)', type: 'textarea', def: notesOf(cfg.description) }],
  submit: (v) => { const d = withPicked(v.description, pickedOf(cfg.description)); return putCfg(g, d ? { description: d } : { delete: 'description' }); },
});
export const resizeDisk = (g: G, key: string, size: string) => openForm({
  title: `Grow ${key} of ${g.name ?? g.vmid}`, ok: 'Grow disk',
  intro: `Now ${size}. Disks can only grow. Grow the partition inside the guest afterwards.`,
  fields: [{ k: 'add', label: 'Add', unit: 'GB', def: '8', check: num(1) }],
  submit: async (v) => { const r = await write('PUT', `/nodes/${g.node}/${g.type}/${g.vmid}/resize`, { disk: key, size: `+${v.add}G` }); return typeof r === 'string' ? { node: g.node, upid: r } : undefined; },
});
/** Take a device out of a guest. A VM disk becomes "unused" first; then it can be deleted for good. */
export const removeDevice = (g: G, key: string, desc: string) => {
  const disk = /^(scsi|virtio|sata|ide|efidisk|tpmstate|mp|unused)\d+$/.test(key) && !/media=cdrom|^none(,|$)/.test(desc);
  return remove({
    what: '', name: `${key} (${desc.split(',')[0]})`, path: gpath(g), method: g.type === 'lxc' ? 'PUT' : 'PUT',
    params: () => settle(g, { delete: key }), typed: disk && key.startsWith('unused'),
    body: key.startsWith('unused') ? 'The disk and its data are deleted for good.' : disk ? 'The disk is detached and kept as "unused"; delete it from there to free the space.' : 'Takes effect now if the guest is off, else at its next start.',
  });
};
