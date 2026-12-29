// Creating a cluster and joining one (Datacenter, Cluster setup).
import { get, opt, write, ApiError } from './api';
import { openForm, type Opt, type Vals } from './form.svelte';
import { ask } from './confirm.svelte';
import { parseJoin, clusterNameCheck } from './clusterjoin';

/** This node's own addresses, to pick one for a cluster link. */
async function addresses(node: string): Promise<Opt[]> {
  const l = (await opt<any[]>(`/nodes/${node}/network`)) ?? [];
  return l.flatMap((i) => [i.address, i.address6].filter(Boolean).map((a: string): Opt => [a, `${a} (${i.iface}${i.comments ? ', ' + String(i.comments).trim() : ''})`]));
}

export const createCluster = (node: string) => openForm({
  title: 'Create a cluster', ok: 'Create cluster',
  intro: `${node} becomes the first node. Other nodes can join afterwards. The name can't be changed later.`,
  fields: [
    { k: 'name', label: 'Cluster name', req: true, check: clusterNameCheck },
    { k: 'link0', label: 'Network for cluster traffic', type: 'select', options: async () => [['', "the address of this node's name"], ...(await addresses(node))], help: 'Needs low delay; a network of its own is best' },
    { k: 'link1', label: 'Second network', type: 'select', options: async () => [['', 'none'], ...(await addresses(node))], help: 'Takes over if the first one fails' },
  ],
  submit: async (v) => {
    if (v.link1 && !v.link0) throw new Error('With a second network, pick an address for the first one too.');
    if (v.link1 && v.link1 === v.link0) throw new Error('The two networks need different addresses.');
    return { node, upid: await write('POST', '/cluster/config', { clustername: v.name, ...(v.link0 ? { link0: v.link0 } : {}), ...(v.link1 ? { link1: v.link1 } : {}) }) };
  },
});

/** Joining replaces this node's certificate and sign-in keys, so the task usually can't be followed to its end. */
async function waitJoin(node: string, upid: string): Promise<string> {
  for (let lost = 0, i = 0; i < 180; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      const t = await get<any>(`/nodes/${node}/tasks/${encodeURIComponent(upid)}/status`);
      lost = 0;
      if (t.status === 'stopped') return t.exitstatus ?? 'unknown';
    } catch (e) {
      if ((e instanceof ApiError && e.status === 401) || ++lost >= 8) return 'OK';
    }
  }
  return 'timeout';
}

export function joinCluster(node: string) {
  const info = (v: Vals) => parseJoin(v.info ?? '');
  const mine = addresses(node); // the choices are asked for again on every key press
  const has = (i: number) => (v: Vals) => !!info(v)?.peerLinks[i];
  const only = (v: Vals) => Object.keys(info(v)?.peerLinks ?? {}).length < 2;
  openForm({
    title: 'Join a cluster', ok: (v) => (info(v)?.totem?.cluster_name ? `Join ${info(v)!.totem.cluster_name}` : 'Join'),
    intro: `Adds ${node} to a cluster that already exists. On a node of that cluster, open Cluster setup and copy the join information.`,
    warn: (v) => (info(v) ? `${node}'s users, permissions, storage list, firewall rules and other Datacenter settings are replaced by the cluster's. Undoing this means taking the node out by hand.` : undefined),
    fields: [
      { k: 'info', label: 'Join information', type: 'textarea', req: true, check: (x) => (parseJoin(x) ? undefined : "This isn't join information. Copy all of it.") },
      { k: 'password', label: 'Root password of the cluster', type: 'password', req: true, show: (v) => !!info(v), help: 'Of the node the information came from' },
      ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({
        k: `link${i}`, label: `This node's address for link ${i}`, type: 'select' as const, show: has(i),
        options: async (v: Vals): Promise<Opt[]> => [['', only(v) ? "the address of this node's name" : 'pick one'], ...(await mine)],
      })),
    ],
    danger: () => true,
    submit: async (v) => {
      const j = info(v)!;
      const links = Object.keys(j.peerLinks);
      const missing = links.filter((i) => !v[`link${i}`]);
      if (links.length > 1 && missing.length) throw new Error(`Pick this node's address for link ${missing.join(' and ')}.`);
      return { node, upid: await write('POST', '/cluster/config/join', { hostname: j.ipAddress, fingerprint: j.fingerprint, password: v.password, ...Object.fromEntries(links.filter((i) => v[`link${i}`]).map((i) => [`link${i}`, v[`link${i}`]])) }) };
    },
    wait: waitJoin,
    done: () => { ask({ level: 'block', title: `${node} is joining`, body: "It now takes over the cluster's sign-ins and gets a new certificate. In about a minute, reload this page, accept the new certificate if the browser asks, and sign in with the cluster's root password. Then check here that the node is listed." }); },
  });
}
