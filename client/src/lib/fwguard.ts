// Asks before a cluster firewall change that could lock people out of the
// nodes, or cut the nodes off from each other. What counts as a risk is in
// fwrisk.ts. The node's own Firewall page has its own checks (nodeforms.ts).
import { ApiError, get, opt, PATIENCE, wentWrong } from './api';
import { ask, type Fact } from './confirm.svelte';
import { nodes } from './cluster.svelte';
import { CLUSTER_FW, groupBase, rulesPath } from './firewall';
import { sameRules, type Rule } from './nodefw';
import { newRisks, unreadGroups, type FwAll } from './fwrisk';

const NOT_SAVED = 'Not saved.';
const groupOf = (base: string) => (base.startsWith(CLUSTER_FW + '/groups/') ? decodeURIComponent(base.slice(CLUSTER_FW.length + 8)) : '');
/** Only these bases' rules reach the nodes and are checked here. */
const guarded = (base: string) => base === CLUSTER_FW || !!groupOf(base);

/** A Ceph that gives no answer is there too, and needs its ports all the more. */
const hasCeph = () => get('/cluster/ceph/status', PATIENCE).then(() => true, (e) => wentWrong(e instanceof ApiError ? e.status : 0, String(e?.message)));

/** The whole cluster's firewall as it is now. Throws if the cluster's own part can't be read. */
async function readAll(): Promise<FwAll> {
  const [opts, rules, ceph, ...per] = await Promise.all([
    get<any>(CLUSTER_FW + '/options'), get<Rule[]>(CLUSTER_FW + '/rules'), hasCeph(),
    ...nodes().map(async (n) => {
      const [o, r] = await Promise.all([opt<any>(`/nodes/${n.node}/firewall/options`), opt<Rule[]>(`/nodes/${n.node}/firewall/rules`)]);
      return { node: n.node!, opts: o, rules: r };
    }),
  ]);
  const ok = per.filter((n) => n.opts && n.rules) as FwAll['nodes'];
  const used = new Set([rules ?? [], ...ok.map((n) => n.rules)].flat().filter((r) => r.type === 'group').map((r) => r.action));
  const groups = await Promise.all([...used].map(async (g) => [g, await opt<Rule[]>(groupBase(g))] as const));
  return { opts: opts ?? {}, rules: rules ?? [], groups: Object.fromEntries(groups.filter(([, r]) => r)) as Record<string, Rule[]>, nodes: ok, ceph, missed: per.filter((n) => !n.opts || !n.rules).map((n) => n.node) };
}

const unchecked = (s: FwAll): Fact[] => {
  const g = unreadGroups(s);
  return [...(s.missed.length ? [{ k: 'w', t: `Couldn't check ${s.missed.join(', ')}` } as Fact] : []), ...(g.length ? [{ k: 'w', t: `Couldn't read security group ${g.join(', ')}` } as Fact] : [])];
};
const KEEP: Fact = { t: 'Open connections stay up, so test with a new one before you close this page' };
const UNDO = 'If you get locked out, sign in at a node\'s own screen and set “enable: 0” in /etc/pve/firewall/cluster.fw.';

/** The cluster's name, or a word to type when it has none. */
async function clusterName(): Promise<string> {
  const st = (await opt<any[]>('/cluster/status')) ?? [];
  return st.find((x) => x.type === 'cluster')?.name ?? nodes()[0]?.node ?? 'firewall';
}

/** Ask if `after` is worse than `before`. False means don't. */
async function worth(before: FwAll, after: FwAll, ok: string, hard = false): Promise<boolean> {
  const risks = newRisks(before, after);
  if (!risks.length) return true;
  const typed = hard || risks.some((f) => f.k === 'b');
  return ask({ level: typed ? 'typed' : 'quick', name: typed ? await clusterName() : undefined, danger: typed, title: 'This could cut you or the nodes off', body: UNDO, facts: [...risks, ...unchecked(after), KEEP], ok });
}

/** The state with one set of rules replaced: the cluster's, or a security group's. */
const withRules = (s: FwAll, base: string, rules: Rule[]): FwAll => (groupOf(base) ? { ...s, groups: { ...s.groups, [groupOf(base)]: rules } } : { ...s, rules });

/** May this firewall's rules become `after`? Always yes for guests, and while the cluster firewall is off. */
async function rulesOk(base: string, after: Rule[], ok: string): Promise<boolean> {
  if (!guarded(base) || !(await get<any>(CLUSTER_FW + '/options'))?.enable) return true;
  const now = await readAll(), next = withRules(now, base, after);
  // The change can bring in a security group nothing used until now.
  for (const g of unreadGroups(next)) { const r = await opt<Rule[]>(groupBase(g)); if (r) next.groups = { ...next.groups, [g]: r }; }
  return worth(now, next, ok);
}

/** Change a list of rules, unless it changed since `rules` was read (rules are addressed by position) or the person says no. */
export async function changeRules(base: string, rules: Rule[], after: Rule[], ok: string, run: () => Promise<unknown>) {
  const now = (await get<Rule[]>(rulesPath(base))) ?? [];
  if (!sameRules(now, rules)) throw new Error('The rules changed meanwhile. Look at them again.');
  if (await rulesOk(base, after, ok)) await run();
}

/** For the rule forms: throws if the rule being edited (`r`) changed meanwhile, or the person says no. Without `r` it is a new rule, which Proxmox puts first. */
export async function guardForm(base: string, r: Rule | undefined, v: Record<string, any>) {
  if (!r && !guarded(base)) return;
  const now = (await get<Rule[]>(rulesPath(base))) ?? [];
  const cur = r && now.find((x) => x.pos === r.pos);
  if (r && (!cur || !sameRules([cur], [r]))) throw new Error('The rules changed meanwhile. Close this and look at them again.');
  const next = { ...r, ...v, pos: r?.pos ?? -1, proto: v.macro ? '' : v.proto, dport: v.macro ? '' : v.dport, enable: Number(v.enable) ? 1 : 0 } as Rule;
  if (!(await rulesOk(base, r ? now.map((x) => (x.pos === r.pos ? next : x)) : [next, ...now], r ? 'Save' : 'Add rule'))) throw new Error(NOT_SAVED);
}

/** For the cluster's options form: throws if a new default policy could lock people out and they say no. */
export async function guardOptions(p: Record<string, string | number>) {
  const gone = String(p.delete ?? '').split(',');
  if (!['policy_in', 'policy_out'].some((k) => p[k] !== undefined || gone.includes(k))) return;
  const now = await readAll();
  const opts = Object.fromEntries(Object.entries({ ...now.opts, ...p }).filter(([k]) => !gone.includes(k)));
  if (!(await worth(now, { ...now, opts }, 'Save', true))) throw new Error(NOT_SAVED);
}

/** Before turning the cluster firewall on or off. False means don't. */
export async function guardSwitch(on: boolean): Promise<boolean> {
  if (!on) return ask({ level: 'quick', danger: true, title: 'Turn off the cluster firewall?', body: 'Nothing is filtered on any node or guest until you turn it back on, including guests with their own firewall on.', facts: [{ k: 'w', t: 'Anyone who can reach the nodes on the network can then reach all their open ports' }], ok: 'Turn off' });
  const now = await readAll();
  const risks = newRisks({ ...now, opts: { ...now.opts, enable: 0 } }, { ...now, opts: { ...now.opts, enable: 1 } });
  const facts = [...risks, ...unchecked(now)];
  const hard = facts.length > 0;
  return ask({
    level: hard ? 'typed' : 'quick', name: hard ? await clusterName() : undefined, danger: hard,
    title: hard ? 'Turning on the firewall could lock you out' : 'Turn on the cluster firewall?',
    body: `It starts filtering on the nodes, and for guests that have their own firewall on.${risks.length ? ' To be safe, first add rules that allow your computer, or put its address in an IP set named “management”.' : ''} ${UNDO}`,
    facts: [...facts, ...(risks.length ? [] : [{ t: 'The web interface and SSH stay reachable' } as Fact]), KEEP], ok: 'Turn on',
  });
}
