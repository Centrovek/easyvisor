// The cluster's resources (nodes, guests, storage), shared by the top-bar
// menus and the pages, refreshed every 15 seconds and right after any change.
import { opt, onWrite, poll, settled } from './api';

export type Res = {
  type: string; id: string; node?: string; status?: string; name?: string; vmid?: number;
  cpu?: number; maxcpu?: number; mem?: number; maxmem?: number; disk?: number; maxdisk?: number;
  uptime?: number; lock?: string; storage?: string; shared?: number; template?: number; hastate?: string; tags?: string; pool?: string; content?: string; plugintype?: string;
};

export const cluster = $state({ loaded: false, /** The last refresh got no answer. */ failed: false, resources: [] as Res[] });

// Sorted once per refresh: tables ask for these for every row. Callers get copies they may sort.
const nodeList = $derived(cluster.resources.filter((r) => r.type === 'node').sort((a, b) => String(a.node).localeCompare(String(b.node))));
const guestList = $derived(cluster.resources.filter((r) => r.type === 'qemu' || r.type === 'lxc').sort((a, b) => (a.vmid ?? 0) - (b.vmid ?? 0)));
const byId = $derived(new Map(guestList.map((g) => [`${g.type}/${g.vmid}`, g])));

export const nodes = () => [...nodeList];
/**
 * Whether a node is off. Proxmox says "unknown" when the cluster doesn't count it as gone, but its
 * status service (pvestatd) sent nothing for 5 minutes, for example because a storage hangs. The
 * node usually runs then, so it can still be asked, and restarted.
 */
export const isOff = (n: Pick<Res, 'status'> | undefined) => !n || n.status === 'offline';
/** Nodes that may answer: those that are online first, then those in an unknown state. Not for choosing where a guest goes. */
export const awake = () => nodeList.filter((n) => !isOff(n)).sort((a, b) => Number(b.status === 'online') - Number(a.status === 'online')).map((n) => n.node!);
/** Every VM and container, templates included. */
export const allGuests = () => [...guestList];
export const guests = () => guestList.filter((r) => !r.template);
export const templates = () => guestList.filter((r) => r.template);
/** One guest or template. */
export const guest = (type: 'qemu' | 'lxc', vmid: number | string) => byId.get(`${type}/${vmid}`);

export async function refresh() {
  const r = await opt<Res[]>('/cluster/resources');
  cluster.failed = !r;
  if (r) {
    cluster.resources = r;
    cluster.loaded = true;
  }
}

let started = false;
export function startCluster() {
  refresh(); // also right after signing in again
  if (started) return;
  started = true;
  poll(refresh, 15000);
  onWrite(settled(refresh, 500));
}
