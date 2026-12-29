// A node's own settings (/nodes/<node>/config): the values as Proxmox keeps
// them, and what to send to change them. Pure, so it can be tested.
import type { Vals } from './form.svelte';

const pairs = (raw: unknown, first: string): Record<string, string> =>
  Object.fromEntries(String(raw ?? '').split(',').filter(Boolean).map((p) => { const i = p.indexOf('='); return i < 0 ? [first, p] : [p.slice(0, i), p.slice(i + 1)]; }));

export const wolOf = (cfg: any) => pairs(cfg?.wakeonlan, 'mac');
export const placeOf = (cfg: any) => pairs(cfg?.location, 'latitude');

export const macCheck = (x: string) => (/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(x) ? undefined : 'Like 1a:2b:3c:4d:5e:6f.');
export const degCheck = (max: number) => (x: string) => (/^-?\d+(\.\d+)?$/.test(x) && Math.abs(+x) <= max ? undefined : `A number from -${max} to ${max}.`);

/** The parameters that turn `cfg` into what the form says; settings left empty go back to their default. */
export function nodeOptParams(cfg: any, v: Vals): Record<string, string | number> {
  if (!v.mac && (v.iface || v.broadcast)) throw new Error('Wake-on-LAN needs the MAC address.');
  if (!v.lat !== !v.lon || (v.place && !v.lat)) throw new Error('The location needs both latitude and longitude.');
  if (/,/.test(v.place ?? '')) throw new Error("The location's name can't contain a comma.");
  const want: Record<string, string> = {
    wakeonlan: v.mac ? [v.mac, v.iface && `bind-interface=${v.iface}`, v.broadcast && `broadcast-address=${v.broadcast}`].filter(Boolean).join(',') : '',
    'startall-onboot-delay': v.delay, 'ballooning-target': v.balloon,
    location: v.lat ? [`latitude=${v.lat}`, `longitude=${v.lon}`, v.place && `name=${v.place}`].filter(Boolean).join(',') : '',
  };
  const out: Record<string, string | number> = {};
  const drop: string[] = [];
  for (const [k, x] of Object.entries(want)) {
    if (x) out[k] = x;
    else if (cfg?.[k] !== undefined && cfg[k] !== '') drop.push(k);
  }
  if (drop.length) out.delete = drop.join(',');
  if (cfg?.digest) out.digest = cfg.digest;
  return out;
}

// ---- subscription ------------------------------------------------------------------

export const SUB_STATE: Record<string, string> = { new: 'Not checked yet', notfound: 'None', active: 'Active', invalid: 'Not valid', expired: 'Expired', suspended: 'Suspended' };
export const keyCheck = (x: string) => (/^\s*pve([1248])([cbsp])-(arm-)?[0-9a-f]{10}\s*$/.test(x) ? undefined : 'Like pve2c-0123456789.');

// ---- services ------------------------------------------------------------------------

export type SvcOp = 'start' | 'stop' | 'reload' | 'restart';
/** Without these this node's API can't be reached any more, so nothing could start them again from here. */
const NO_STOP = ['pveproxy', 'pvedaemon', 'pve-cluster'];
const WEB = ['pveproxy', 'pvedaemon', 'pve-cluster'];
const CLUSTER = ['pve-cluster', 'corosync'];
const HA = ['corosync', 'pve-cluster', 'pve-ha-lrm', 'pve-ha-crm', 'watchdog-mux'];

export const svcRuns = (x: any) => x.state === 'running' || x['active-state'] === 'active';
export function svcOps(x: any): SvcOp[] {
  if (!svcRuns(x)) return x['unit-state'] === 'masked' || x['unit-state'] === 'not-found' ? [] : ['start'];
  return ['restart', 'reload', ...(NO_STOP.includes(x.name) ? [] : ['stop' as const])];
}
/** How hard to ask, and what to say, before doing this to a service. */
export function svcAsk(op: SvcOp, name: string): { level: 'none' | 'quick' | 'typed'; facts: { t: string; k?: 'w' | 'b' }[] } {
  if (op === 'start') return { level: 'none', facts: [] };
  const facts: { t: string; k?: 'w' | 'b' }[] = [];
  if (op !== 'reload' && WEB.includes(name)) facts.push({ t: 'The web interface on this node pauses for a few seconds' });
  if (op === 'restart' && CLUSTER.includes(name)) facts.push({ k: 'w', t: 'The node briefly drops out of the cluster' });
  if (op === 'stop' && name === 'corosync') facts.push({ k: 'b', t: 'The node leaves the cluster until this is started again, and guests can no longer be changed on it' });
  if (op === 'stop' && HA.includes(name)) facts.push({ k: 'b', t: 'With high availability in use, the node can restart itself and its protected guests move' });
  else if (op === 'stop') facts.push({ t: 'It starts again when the node restarts' });
  const hard = op !== 'reload' && (CLUSTER.includes(name) || (op === 'stop' && HA.includes(name)));
  if (hard) facts.push({ k: 'w', t: 'Type the node name to go ahead' });
  return { level: hard ? 'typed' : 'quick', facts };
}
/** The journal puts a position marker before the first line and after the last one. */
export const logLines = (l: string[] | null) => (l ?? []).filter((x) => !/^s=[0-9a-f]+;i=/.test(x));

// ---- package repositories --------------------------------------------------------------

export type Repo = { path: string; index: number; on: boolean; name: string; url: string; what: string; third: boolean; notes: string[] };
/** One entry per repository, with what Proxmox says about it. */
export function repoList(r: any): Repo[] {
  return (r?.files ?? []).flatMap((f: any) => (f.repositories ?? []).map((x: any, index: number): Repo => {
    const about = (r.infos ?? []).filter((i: any) => i.path === f.path && +i.index === index);
    const origin = about.find((i: any) => i.kind === 'origin')?.message;
    const url = (x.URIs ?? []).join(' ');
    return {
      path: f.path, index, on: !!x.Enabled, url, third: origin ? !/^(debian|proxmox)$/i.test(origin) : !/(^|\.)(debian\.org|proxmox\.com)$/.test(host(url)),
      name: x.Comment?.trim() || (origin ?? host(url) ?? url), what: [(x.Suites ?? []).join(' '), (x.Components ?? []).join(' ')].filter(Boolean).join(' · ') + ((x.Types ?? []).includes('deb') ? '' : ' · source code'),
      notes: about.filter((i: any) => i.kind !== 'origin' && i.kind !== 'badge').map((i: any) => i.message),
    };
  }));
}
/** What turning a repository off means for the node. */
export const offNote = (r: Repo) =>
  /(^|\.)proxmox\.com$/.test(host(r.url)) ? 'The node gets no more Proxmox updates from it, security fixes included, until you turn it on again or use another Proxmox repository.'
    : r.third ? 'Programs installed from it get no more updates until you turn it on again.'
      : 'The node gets no more system updates from it, security fixes included, until you turn it on again.';
const host = (u: string) => u.replace(/^\w+:\/+/, '').split(/[/:\s]/)[0];

// ---- API access log --------------------------------------------------------------------

/** One value picked in the statistics. `user` '-' is a request without a sign-in; `span` is the first and last second. */
export type LogPick = { user?: string; client?: string; group?: string; status?: number; span?: [number, number] };
export type LogFilter = { q: string; method: string; only: '' | 'errors' | 'signin'; hours: number; pick?: LogPick };
/** What the log and its statistics both filter by. */
export function filterParams(f: LogFilter, now: number): URLSearchParams {
  const p = new URLSearchParams(), k = f.pick ?? {};
  if (f.q.trim()) p.set('search', f.q.trim());
  if (f.method) p.set('method', f.method);
  if (f.only) p.set('min-status', '400');
  if (f.only === 'signin') { p.set('path', '/access/ticket'); p.set('method', 'POST'); }
  if (k.user) { p.set('auth-id', k.user); p.set('auth-id-exact', '1'); }
  if (k.client) p.set('client', k.client);
  if (k.group) p.set('path-group', k.group);
  if (k.status) { p.set('min-status', String(k.status)); p.set('max-status', String(k.status)); }
  if (k.span) { p.set('since', String(k.span[0])); p.set('until', String(k.span[1])); }
  else if (f.hours) p.set('since', String(Math.floor(now - f.hours * 3600)));
  return p;
}
export function accessQuery(f: LogFilter, now: number, cursor?: string): string {
  const p = new URLSearchParams([['limit', '100'], ...filterParams(f, now)]);
  if (cursor) p.set('cursor', cursor);
  return p.toString();
}
/** The path without the /api2/json in front, readable. */
export function shortUri(u: string | undefined): string {
  const x = (u ?? '').replace(/^\/api2\/(json|extjs|html|png)(?=\/|$)/, '') || '/';
  try { return decodeURIComponent(x); } catch { return x; }
}

// ---- QEMU monitor -----------------------------------------------------------------------

/** What a monitor command does to the running VM, if it needs asking first. */
export function monitorRisk(cmd: string): string | undefined {
  const c = cmd.trim().split(/\s+/)[0];
  if (c === 'q' || c === 'quit') return 'The VM is switched off at once, like pulling its power cord.';
  if (c === 'system_reset') return 'The VM restarts at once, like pressing its reset button.';
  if (c === 'system_powerdown') return 'The VM is asked to shut down.';
  if (c === 'stop' || c === 's') return 'The VM freezes until you type cont.';
  if (/^(loadvm|delvm|drive_del|device_del|migrate|commit|block_resize)$/.test(c)) return "This changes the VM's disks, devices or state directly, without Proxmox knowing.";
  return undefined;
}
