// What a change to the cluster firewall puts at risk on the nodes: getting to
// the web interface and SSH, the nodes talking to each other, and Ceph. No API
// calls, so it can be tested; fwguard.ts reads the state and asks.
//
// Proxmox reads a node's own rules first, then the cluster's. After those it
// always lets in the node's own network and the "management" IP set (web
// interface, SSH, migration) and the cluster's own traffic, and then the
// default policy decides. So a rule that blocks comes before those exceptions.
import type { Fact } from './confirm.svelte';
import { portState, type Rule } from './nodefw';

export type FwAll = {
  opts: any;
  rules: Rule[];
  /** Rules of the security groups in use. One that couldn't be read is missing. */
  groups: Record<string, Rule[]>;
  nodes: { node: string; opts: any; rules: Rule[] }[];
  ceph: boolean;
  /** Nodes that couldn't be read. */
  missed: string[];
};
type Placed = Rule & { where: string };
type Risk = { rank: number; k: 'w' | 'b'; text: (on: string) => string };

const on = (x: unknown) => x !== undefined && x !== null && Number(x) !== 0;
const names = (l: string[]) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0]);
const blocks = (policy: unknown, def: string) => (policy ?? def) !== 'ACCEPT';

/** The rules a node goes through, in order, with security groups filled in. */
export function rulesOn(s: FwAll, node: FwAll['nodes'][number]): Placed[] {
  const place = (l: Rule[], where: string): Placed[] => l.flatMap((r) => r.type !== 'group' ? [{ ...r, where }]
    : r.enable ? (s.groups[r.action] ?? []).map((g) => ({ ...g, iface: r.iface ?? g.iface, where: `security group ${r.action}` })) : []);
  return [...place(node.rules, node.node), ...place(s.rules, 'the cluster')];
}
const ruleName = (r: Placed) => (r.comment ? `The rule “${r.comment}”` : r.pos < 0 ? 'The new rule' : `Rule ${r.pos} of ${r.where}`);

const PORTS: { key: string; port: number; proto: string; name: string }[] = [
  { key: 'web', port: 8006, proto: 'tcp', name: 'the web interface (port 8006)' },
  { key: 'ssh', port: 22, proto: 'tcp', name: 'SSH (port 22)' },
  { key: 'corosync', port: 5405, proto: 'udp', name: 'the cluster\'s own traffic between nodes' },
  { key: 'cephmon', port: 6789, proto: 'tcp', name: 'Ceph' },
  { key: 'ceph', port: 6800, proto: 'tcp', name: 'Ceph' },
];

/** What is at risk on one node, by kind. Rank 0 is fine; higher is worse. */
function risksOf(s: FwAll, node: FwAll['nodes'][number]): Map<string, Risk> {
  const out = new Map<string, Risk>();
  if (!on(s.opts?.enable) || node.opts?.enable === 0) return out;
  const rules = rulesOn(s, node), closed = blocks(s.opts?.policy_in, 'DROP');
  for (const p of PORTS) {
    const ceph = p.key.startsWith('ceph'), corosync = p.key === 'corosync';
    if (ceph && !s.ceph || corosync && s.nodes.length + s.missed.length < 2) continue;
    const st = portState(rules, p.port, p.proto);
    if (st.state === 'blocked') {
      const from = st.by!.source ? ` from ${st.by!.source}` : '';
      out.set(p.key, { rank: from ? 3 : 4, k: 'b', text: (n) => `${ruleName(st.by!)} blocks ${p.name}${from} on ${n}${corosync ? ', so nodes can drop out of the cluster' : ''}` });
    } else if (st.state === 'some' && (st.block || closed) && !ceph && !corosync)
      out.set(p.key, { rank: 1, k: 'w', text: (n) => `Only ${st.by!.source ?? 'what a rule allows'}${st.block ? '' : ', the node\'s own network and the “management” IP set'} can reach ${p.name} on ${n}` });
    else if (st.state === 'default' && closed && ceph)
      out.set(p.key, { rank: 2, k: 'w', text: (n) => `No rule allows ${p.name} on ${n}, so storage on Ceph can stop` });
    else if (st.state === 'default' && closed && !corosync)
      out.set(p.key, { rank: 2, k: 'w', text: (n) => `No rule allows ${p.name} on ${n}, so only the node's own network and the “management” IP set can reach it` });
  }
  if (blocks(s.opts?.policy_out, 'ACCEPT'))
    out.set('out', { rank: 2, k: 'w', text: (n) => `Outgoing traffic without a rule is blocked on ${n}: name lookups, updates and network storage need rules` });
  return out;
}

/** What `after` makes worse than `before`, one line for all the nodes it is the same on. */
export function newRisks(before: FwAll, after: FwAll): Fact[] {
  const lines = new Map<string, { k: 'w' | 'b'; text: Risk['text']; on: string[] }>();
  for (const n of after.nodes) {
    const old = before.nodes.find((x) => x.node === n.node);
    const was = old ? risksOf(before, old) : new Map<string, Risk>();
    for (const [key, r] of risksOf(after, n)) {
      if (r.rank <= (was.get(key)?.rank ?? 0)) continue;
      const id = r.text('');
      const l = lines.get(id) ?? { k: r.k, text: r.text, on: [] };
      if (!l.on.includes(n.node)) l.on.push(n.node);
      lines.set(id, l);
    }
  }
  return [...lines.values()].sort((a, b) => (a.k === b.k ? 0 : a.k === 'b' ? -1 : 1))
    .map((l) => ({ k: l.k, t: l.text(l.on.length > 1 && l.on.length === after.nodes.length && !after.missed.length ? 'every node' : names(l.on)) }));
}

/** Security groups in use that aren't in `groups`, so weren't checked. */
export const unreadGroups = (s: FwAll): string[] =>
  [...new Set([s.rules, ...s.nodes.map((n) => n.rules)].flat().filter((r) => r.type === 'group' && r.enable && !s.groups[r.action]).map((r) => r.action))];
