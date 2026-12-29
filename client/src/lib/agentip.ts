// A VM's addresses, from the guest agent inside it. Each question an agent
// doesn't answer is a failed request in the node's log, so a silent one is
// asked less and less often.
import { opt } from './api';

const MIN = 30, MAX = 1800;
const silent = new Map<string, { next: number; wait: number; up: number }>();

/** IPv4 addresses, or none when the VM is off, has no agent, or its agent was silent just now. */
export async function agentAddresses(base: string, on: boolean, cur: { status?: string; uptime?: number } | null, now = Date.now() / 1000): Promise<string[]> {
  const up = cur?.uptime ?? 0;
  if (!on || cur?.status !== 'running') { silent.delete(base); return []; }
  let s = silent.get(base);
  if (s && up < s.up) s = undefined; // started again since
  if (s && now < s.next) return [];
  const r = await opt<any>(base + '/agent/network-get-interfaces');
  if (!r) {
    const wait = s ? Math.min(MAX, s.wait * 2) : MIN;
    silent.set(base, { next: now + wait, wait, up });
    return [];
  }
  silent.delete(base);
  return (r.result ?? []).filter((x: any) => x.name !== 'lo').flatMap((x: any) => (x['ip-addresses'] ?? []).filter((a: any) => a['ip-address-type'] === 'ipv4').map((a: any) => a['ip-address']));
}
