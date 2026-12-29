// The text one node gives another so it can join its cluster. The same format
// as the standard Proxmox page's "Join Information", so either page can read
// what the other made: base64 of JSON with ipAddress, fingerprint, peerLinks,
// ring_addr and totem. Pure, so it can be tested.

export type JoinInfo = { ipAddress: string; fingerprint: string; peerLinks: Record<string, string>; ring_addr?: string[]; totem?: any };

const FP = /^([A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2}$/;
/** "address=10.0.0.1,priority=5" or "10.0.0.1" → "10.0.0.1" */
export const linkAddress = (raw: unknown) => {
  const x = String(raw ?? '').split(',');
  return (x.find((p) => p.startsWith('address=')) ?? x.find((p) => !p.includes('=')) ?? '').replace(/^address=/, '');
};

/** A node's cluster links, by number, from its entry in the join data or the node list. */
export function linksOf(n: Record<string, any> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(n ?? {})) {
    const m = k.match(/^ring(\d+)_addr$/);
    if (m && v) out[m[1]] = linkAddress(v);
  }
  return out;
}

/** Build the text from what GET /cluster/config/join returns. */
export function encodeJoin(d: { nodelist: any[]; preferred_node: string; totem: any }): string {
  const me = d.nodelist.find((n) => n.name === d.preferred_node) ?? d.nodelist[0];
  if (!me?.pve_addr || !me?.pve_fp) throw new Error("Proxmox didn't give this node's address and fingerprint.");
  const peerLinks = linksOf(me);
  return btoa(JSON.stringify({ ipAddress: me.pve_addr, fingerprint: me.pve_fp, peerLinks, ring_addr: Object.values(peerLinks), totem: d.totem }));
}

/** Read pasted join text. Returns null if it isn't one. */
export function parseJoin(text: string): JoinInfo | null {
  try {
    const o = JSON.parse(atob(text.replace(/\s/g, '')));
    if (typeof o?.ipAddress !== 'string' || !o.ipAddress || !FP.test(o.fingerprint ?? '')) return null;
    // older versions only had the plain list
    const peerLinks = o.peerLinks && typeof o.peerLinks === 'object' ? o.peerLinks : Object.fromEntries((Array.isArray(o.ring_addr) ? o.ring_addr : []).map((a: string, i: number) => [i, a]));
    return { ...o, peerLinks: Object.fromEntries(Object.entries(peerLinks).map(([k, v]) => [k, linkAddress(v)])) };
  } catch {
    return null;
  }
}

/** Corosync allows 15 characters at most. */
export const clusterNameCheck = (x: string) =>
  x.length > 15 ? 'At most 15 characters.' : /^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?$/.test(x) ? undefined : 'Letters, digits and - only, not at the start or end.';
