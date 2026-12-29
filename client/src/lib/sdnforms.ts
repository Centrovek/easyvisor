// Forms and actions for the SDN pages. Everything here is saved as a waiting
// change; nothing reaches the nodes until applySdn. IPAM and DNS services are
// the exception: Proxmox uses those as soon as they are saved.
import { ApiError, get, opt, write, waitTask, taskOk } from './api';
import { ask } from './confirm.svelte';
import { nodes, allGuests } from './cluster.svelte';
import { openForm, type Field, type Opt, type Vals } from './form.svelte';
import { remove, num } from './editors';
import { bridges } from './creators';
import * as S from './sdn';
import { unread } from './rights.svelte';

const enc = encodeURIComponent;
const { SDN, next, words, on, params } = S;
const pending = (path: string) => opt<any[]>(`${SDN}/${path}?pending=1`);
const routeMapList = () => pending('route-maps/entries');
/**
 * Prefix lists with their entries. Proxmox 9.3 leaves the entries out unless
 * asked with verbose=1, which older versions refuse as an unknown setting.
 * Any other failure gives null: a list without its entries must never be
 * shown as empty, because saving replaces them all.
 */
async function prefixListList(): Promise<any[] | null> {
  try { return await get<any[]>(`${SDN}/prefix-lists?pending=1&verbose=1`); }
  catch (e) { return e instanceof ApiError && e.status === 400 ? pending('prefix-lists') : null; }
}
const READ: Record<string, () => Promise<any[] | null>> = { 'route-maps': routeMapList, 'prefix-lists': prefixListList };
const listOf = async (path: string) => ((await (READ[path] ?? (() => pending(path)))()) ?? []).filter((x) => S.stateOf(x) !== 'deleted').map(next);
const WAITS = 'Saved as a waiting change. Nothing reaches the nodes until you apply it.';
const chosen = (cur: string, l: Opt[], empty?: string): Opt[] => [...(empty !== undefined ? [['', empty] as Opt] : []), ...l, ...(cur && !l.some(([x]) => x === cur) ? [[cur, `${cur} (not found)`] as Opt] : [])];

// ---- which nodes ------------------------------------------------------------------

function nodeFields(cur: unknown, what: string): Field[] {
  const have = words(cur), all = [...new Set([...nodes().map((n) => n.node!), ...have])]; // the saved ones too, also when the list couldn't be read
  return [
    { k: 'allnodes', label: `Every node ${what}`, type: 'check', def: have.length ? '' : '1' },
    ...all.map((n) => ({ k: 'n_' + n, label: n, type: 'check' as const, def: !have.length || have.includes(n) ? '1' : '', show: (v: Vals) => !v.allnodes })),
  ];
}
function nodesValue(v: Vals): string {
  if (v.allnodes) return '';
  const l = Object.keys(v).filter((k) => k.startsWith('n_') && v[k]).map((k) => k.slice(2));
  if (!l.length) throw new Error('Pick at least one node.');
  return l.join(',');
}

// ---- applying ------------------------------------------------------------------------

/** Every SDN object, with what is waiting. `null` if the zones can't be read. */
export async function loadAll(): Promise<S.Lists | null> {
  const p = '?pending=1';
  const [zones, vnets, controllers, fab, routeMaps, prefixLists] = await Promise.all([
    opt<any[]>(`${SDN}/zones${p}`), opt<any[]>(`${SDN}/vnets${p}`), opt<any[]>(`${SDN}/controllers${p}`), opt<any>(`${SDN}/fabrics/all${p}`), routeMapList(), prefixListList(),
  ]);
  if (!zones || ['vnets', 'controllers', 'fabrics/all'].some((x) => unread(`${SDN}/${x}`))) return null; // a part missing would look like there is none
  const subnets = (await Promise.all((vnets ?? []).map((x) => S.named(x, ['vnet'])).map(async (x) => ((await opt<any[]>(`${SDN}/vnets/${enc(x.vnet)}/subnets${p}`)) ?? []).map((s) => ({ ...s, vnet: x.vnet }))))).flat();
  return S.withNames({ zones, vnets: vnets ?? [], subnets, controllers: controllers ?? [], fabrics: fab?.fabrics ?? [], fabricNodes: fab?.nodes ?? [], routeMaps: routeMaps ?? [], prefixLists: prefixLists ?? [] });
}

/** How many guests have a network card on each bridge or virtual network, and which guests couldn't be read. */
export async function guestNets(): Promise<{ on: Map<string, any[]>; missed: number }> {
  const m = new Map<string, any[]>();
  let missed = 0;
  await Promise.all(allGuests().map(async (g) => {
    const c = await opt<any>(`/nodes/${g.node}/${g.type}/${g.vmid}/config`);
    if (!c) { missed++; return; }
    const br = new Set(Object.entries(c).filter(([k]) => /^net\d+$/.test(k)).map(([, x]) => S.parseProps(x).bridge).filter(Boolean));
    for (const b of br) m.set(b, [...(m.get(b) ?? []), g]);
  }));
  return { on: m, missed };
}

const fail = (title: string, e: unknown) => ask({ level: 'block', title, body: e instanceof Error ? e.message : String(e) });
const key = (c: S.Change[]) => JSON.stringify(c);

/** Apply every waiting change, after saying what it does. `shown` is what the person was looking at. */
export async function applySdn(shown: S.Change[], busy: (b: boolean) => void) {
  const now = await loadAll();
  if (!now) return void fail("Couldn't read the waiting changes", 'Nothing was applied.');
  if (key(S.changesOf(now)) !== key(shown)) return void ask({ level: 'block', title: 'The waiting changes are different now', body: 'Someone changed them since this page loaded. Look at them again, then apply.' });
  const { on: used, missed } = shown.some((c) => c.kind === 'vnets' && c.state === 'deleted') ? await guestNets() : { on: new Map<string, any[]>(), missed: 0 };
  const { risky, facts } = S.applyRisk(shown, (v) => used.get(v)?.length ?? 0);
  if (missed) facts.unshift({ k: 'w', t: `${missed} guest${missed === 1 ? '' : 's'} couldn't be checked for networks that go away` });
  const n = shown.length;
  if (!(await ask({ level: risky || missed ? 'typed' : 'quick', name: 'apply', danger: risky, title: `Apply ${n} SDN change${n === 1 ? '' : 's'} on every node?`, body: 'All waiting changes are applied together, also ones made by other people.', facts, ok: 'Apply' }))) return;
  busy(true);
  try {
    const upid = await write<string>('PUT', SDN);
    const st = upid ? await waitTask(String(upid).split(':')[1], upid, 180) : 'OK';
    if (st === 'timeout') await fail('No result yet', "Three minutes have passed. Either the nodes are still reloading, or one can't be reached with its new settings. Check Tasks.");
    else if (!taskOk(st)) await fail("The changes didn't apply everywhere", `${st}. The task's log in Tasks says which node failed.`);
    else if (st.startsWith('WARNINGS')) await fail('Applied, with warnings', "The task's log in Tasks lists them.");
  } catch (e) { await fail("Couldn't apply the changes", e); }
  busy(false);
}
/** Drop every waiting change. */
export async function discardSdn(shown: S.Change[]) {
  const n = shown.length;
  if (!(await ask({ level: 'quick', danger: true, title: `Discard ${n} waiting SDN change${n === 1 ? '' : 's'}?`, body: 'Everything goes back to what is in use on the nodes now, also changes made by other people.', ok: 'Discard' }))) return;
  try { await write('POST', `${SDN}/rollback`); } catch (e) { await fail("Couldn't discard the changes", e); }
}
/** What applying would change in a node's files. */
export const previewSdn = (node: string) => get<{ 'frr-diff'?: string | null; 'interfaces-diff'?: string | null }>(`${SDN}/dry-run?node=${enc(node)}`);

// ---- zones ----------------------------------------------------------------------------

export async function zoneForm(z?: any) {
  const [ctl, ipams, dns, fab] = await Promise.all([listOf('controllers'), opt<any[]>(`${SDN}/ipams`), opt<any[]>(`${SDN}/dns`), opt<any>(`${SDN}/fabrics/all?pending=1`)]);
  const cur = z ? next(z) : null, d = (k: string) => (cur?.[k] == null ? '' : String(cur[k])), tick = (k: string) => (on(cur?.[k]) ? '1' : '');
  const is = (...t: string[]) => (v: Vals) => t.includes(cur?.type ?? v.type);
  const evpn: Opt[] = ctl.filter((c) => c.type === 'evpn').map((c) => [c.controller, c.controller]);
  const fabs: Opt[] = (fab?.fabrics ?? []).map(next).map((f: any) => [f.id, `${f.id} (${S.PROTOCOLS[f.protocol] ?? f.protocol})`]);
  const secondary = words(cur?.['secondary-controllers']), exits = words(cur?.exitnodes);
  const named = [...new Set([...nodes().map((n) => n.node!), ...exits])];
  const others = [...new Set([...evpn.map(([c]) => c), ...secondary])];
  const tag = num(1, 4094), vxlan = num(1, 16777215);
  openForm({
    title: cur ? `Edit zone ${cur.zone}` : 'Add an SDN zone', ok: cur ? 'Save' : 'Add zone',
    intro: `A zone says how its networks reach the wire. ${WAITS}`,
    warn: (v) => (is('evpn')(v) && !evpn.length ? 'An EVPN zone needs an EVPN controller. Add one under Fabrics & controllers first.' : undefined),
    fields: [
      ...(cur ? [] : [{ k: 'zone', label: 'Name', req: true, check: S.idCheck },
        { k: 'type', label: 'Type', type: 'select' as const, options: [['simple', 'Simple: separate on each node'], ['vlan', 'VLAN: tagged on a bridge'], ['qinq', 'QinQ: VLANs inside a VLAN'], ['vxlan', 'VXLAN: a tunnel between nodes'], ['evpn', 'EVPN: tunnels with routing']] as Opt[] }]),
      { k: 'dhcp', label: 'Hand out addresses (DHCP)', type: 'check', def: tick('dhcp'), show: is('simple'), help: 'Needs the dnsmasq package on every node' },
      { k: 'bridge', label: 'Bridge', type: 'select', def: d('bridge'), show: is('vlan', 'qinq'), req: true, options: async () => chosen(d('bridge'), (await bridges(named.find((n) => nodes().find((x) => x.node === n)?.status === 'online') ?? '')).filter(([b]) => /^vmbr|^br/.test(b))), help: 'Must exist on every node of the zone' },
      { k: 'tag', label: 'Outer VLAN tag', def: d('tag'), show: is('qinq'), req: true, check: tag },
      { k: 'vlan-protocol', label: 'Outer VLAN type', type: 'select', def: d('vlan-protocol') || '802.1q', show: is('qinq'), options: [['802.1q', '802.1Q (usual)'], ['802.1ad', '802.1ad']] },
      { k: 'fabric', label: 'Reach the nodes through', type: 'select', def: d('fabric'), show: is('vxlan'), options: chosen(d('fabric'), fabs, 'addresses below') },
      { k: 'peers', label: "Nodes' addresses", def: words(cur?.peers).join(', '), show: (v) => is('vxlan')(v) && !v.fabric, req: true, wide: true, check: S.ipsCheck, placeholder: '10.0.0.1, 10.0.0.2, 10.0.0.3' },
      { k: 'vxlan-port', label: 'UDP port', def: d('vxlan-port'), show: is('vxlan'), more: true, placeholder: '4789', check: num(1024, 65535) },
      { k: 'controller', label: 'Controller', type: 'select', def: d('controller'), show: is('evpn'), req: true, options: chosen(d('controller'), evpn) },
      { k: 'vrf-vxlan', label: 'Routing VXLAN ID', def: d('vrf-vxlan'), show: is('evpn'), req: true, check: vxlan, help: 'Different from every network in it' },
      ...named.map((n) => ({ k: 'x_' + n, label: `${n} is an exit node`, type: 'check' as const, def: exits.includes(n) ? '1' : '', show: is('evpn'), help: 'Lets this zone out to the normal network' })),
      { k: 'exitnodes-primary', label: 'Use this exit node first', type: 'select', def: d('exitnodes-primary'), show: is('evpn'), more: true, options: chosen(d('exitnodes-primary'), named.map((n) => [n, n])  , 'share between them') },
      { k: 'exitnodes-local-routing', label: 'Exit nodes can reach the guests themselves', type: 'check', def: tick('exitnodes-local-routing'), show: is('evpn'), more: true },
      { k: 'advertise-subnets', label: 'Announce whole subnets', type: 'check', def: tick('advertise-subnets'), show: is('evpn'), more: true, help: 'So quiet guests can be reached too' },
      { k: 'disable-arp-nd-suppression', label: "Don't answer ARP for guests", type: 'check', def: tick('disable-arp-nd-suppression'), show: is('evpn'), more: true, help: 'Needed when an address moves between guests' },
      { k: 'mac', label: 'Gateway MAC address', def: d('mac'), show: is('evpn'), more: true, placeholder: 'chosen for you', check: S.macCheck },
      { k: 'rt-import', label: 'Also import route targets', def: words(cur?.['rt-import']).join(', '), show: is('evpn'), more: true, placeholder: '65000:1000', check: (x) => (words(x).every((t) => /^\d+:\d+$/.test(t)) ? undefined : 'Like 65000:1000, separated by commas.') },
      ...others.map((c) => ({ k: 'c_' + c, label: `Also announce through ${c}`, type: 'check' as const, def: secondary.includes(c) ? '1' : '', more: true, show: (v: Vals) => is('evpn')(v) && v.controller !== c })),
      { k: 'mtu', label: 'MTU', def: d('mtu'), check: num(576, 65520), placeholder: 'automatic', help: 'VXLAN and EVPN need 50 less than the network under them', more: true },
      { k: 'ipam', label: 'Addresses kept by', type: 'select', def: cur ? d('ipam') : 'pve', options: chosen(d('ipam'), (ipams ?? []).map((i) => [i.ipam, i.ipam === 'pve' ? 'Proxmox (pve)' : i.ipam]), 'nothing'), more: true },
      { k: 'dns', label: 'DNS service', type: 'select', def: d('dns'), options: chosen(d('dns'), (dns ?? []).map((x) => [x.dns, x.dns]), 'none'), more: true },
      { k: 'dnszone', label: 'DNS domain', def: d('dnszone'), show: (v) => !!v.dns, placeholder: 'lab.example.com', more: true },
      { k: 'reversedns', label: 'Reverse DNS service', type: 'select', def: d('reversedns'), options: chosen(d('reversedns'), (dns ?? []).map((x) => [x.dns, x.dns]), 'none'), more: true },
      { k: 'bridge-disable-mac-learning', label: 'Turn off MAC learning on the bridge', type: 'check', def: tick('bridge-disable-mac-learning'), show: is('vlan', 'qinq'), more: true },
      ...nodeFields(cur?.nodes, 'has this zone'),
    ],
    submit: async (v) => {
      const t = cur?.type ?? v.type;
      const flag = (k: string) => (v[k] ? 1 : on(cur?.[k]) ? 0 : undefined);
      const want: Record<string, string | number | string[] | undefined> = { mtu: v.mtu, ipam: v.ipam, dns: v.dns, dnszone: v.dnszone ?? '', reversedns: v.reversedns, nodes: nodesValue(v) };
      if (t === 'simple') want.dhcp = v.dhcp ? 'dnsmasq' : '';
      if (t === 'vlan' || t === 'qinq') Object.assign(want, { bridge: v.bridge, 'bridge-disable-mac-learning': flag('bridge-disable-mac-learning') });
      if (t === 'qinq') Object.assign(want, { tag: v.tag, 'vlan-protocol': v['vlan-protocol'] });
      if (t === 'vxlan') Object.assign(want, { fabric: v.fabric, peers: v.fabric ? '' : words(v.peers).join(','), 'vxlan-port': v['vxlan-port'] });
      if (t === 'evpn') {
        const ex = named.filter((n) => v['x_' + n]);
        if (v['exitnodes-primary'] && !ex.includes(v['exitnodes-primary'])) throw new Error(`${v['exitnodes-primary']} has to be an exit node to be used first.`);
        Object.assign(want, { controller: v.controller, 'vrf-vxlan': v['vrf-vxlan'], exitnodes: ex.join(','), 'exitnodes-primary': v['exitnodes-primary'], mac: v.mac?.trim(), 'rt-import': words(v['rt-import']).join(','), 'secondary-controllers': others.filter((c) => v['c_' + c]) });
        for (const k of ['exitnodes-local-routing', 'advertise-subnets', 'disable-arp-nd-suppression']) want[k] = flag(k);
      }
      if (cur) await write('PUT', `${SDN}/zones/${enc(cur.zone)}`, params(want, cur));
      else await write('POST', `${SDN}/zones`, { zone: v.zone, type: t, ...params(want, null) });
    },
  });
}
export const delZone = (z: any) => remove({ what: 'zone', name: z.zone, path: `${SDN}/zones/${enc(z.zone)}`, body: 'Proxmox refuses while it has virtual networks. The nodes keep it until you apply.' });

// ---- virtual networks --------------------------------------------------------------------

export async function vnetForm(x?: any, zone?: string) {
  const zones = await listOf('zones');
  const cur = x ? next(x) : null;
  const typeOf = (v: Vals) => zones.find((z) => z.zone === (cur?.zone ?? v.zone))?.type;
  const tagged = (v: Vals) => typeOf(v) !== 'simple';
  openForm({
    title: cur ? `Edit ${cur.vnet}` : 'Add a virtual network', ok: cur ? 'Save' : 'Add network',
    intro: zones.length ? `Guests attach to it like to a bridge, on every node of its zone. ${WAITS}` : 'A virtual network lives in a zone. Add a zone first.',
    fields: [
      ...(cur ? [] : [{ k: 'vnet', label: 'Name', req: true, check: S.idCheck }, { k: 'zone', label: 'Zone', type: 'select' as const, req: true, def: zone ?? zones[0]?.zone, options: zones.map((z) => [z.zone, `${z.zone} (${S.ZONE_TYPES[z.type] ?? z.type})`] as Opt) }]),
      { k: 'tag', label: 'VLAN tag or VXLAN ID', def: cur?.tag ? String(cur.tag) : '', req: true, show: tagged, check: (t, v) => num(1, ['vxlan', 'evpn'].includes(typeOf(v)) ? 16777215 : 4094)(t) },
      { k: 'alias', label: 'Description', def: cur?.alias ?? '' },
      { k: 'vlanaware', label: 'Guests may use VLAN tags inside it', type: 'check', def: on(cur?.vlanaware) ? '1' : '', more: true },
      { k: 'isolate-ports', label: "Guests can't reach each other", type: 'check', def: on(cur?.['isolate-ports']) ? '1' : '', more: true, help: 'They still reach the gateway. Holds between guests on the same node' },
    ],
    submit: async (v) => {
      const flag = (k: string) => (v[k] ? 1 : on(cur?.[k]) ? 0 : undefined);
      const want = { tag: tagged(v) ? v.tag : undefined, alias: v.alias, vlanaware: flag('vlanaware'), 'isolate-ports': flag('isolate-ports') };
      if (cur) await write('PUT', `${SDN}/vnets/${enc(cur.vnet)}`, params(want, cur));
      else await write('POST', `${SDN}/vnets`, { vnet: v.vnet, zone: v.zone, ...params(want, null) });
    },
  });
}
export async function delVnet(x: any) {
  const { on: used, missed } = await guestNets();
  const l = (used.get(x.vnet) ?? []).map((g) => g.name ?? g.vmid);
  return remove({ what: 'virtual network', name: x.vnet, path: `${SDN}/vnets/${enc(x.vnet)}`, typed: l.length > 0,
    body: `${l.length ? `Used by ${l.slice(0, 8).join(', ')}${l.length > 8 ? ` and ${l.length - 8} more` : ''}. They lose this network once you apply.` : 'The nodes keep it until you apply.'}${missed ? ` Couldn't check ${missed} guest${missed === 1 ? '' : 's'}.` : ''} Its subnets have to go first.` });
}

export async function subnetForm(vnet: string, zone: any, s?: any) {
  if (!s && on((await listOf('vnets')).find((x) => x.vnet === vnet)?.vlanaware)) return void ask({ level: 'block', title: `${vnet} can't have a subnet`, body: `Guests may use VLAN tags inside ${vnet}, and Proxmox refuses subnets on such a network. Edit the network and turn that off first.` });
  const cur = s ? next(s) : null;
  const ranges = S.rangeText(S.readRanges(cur?.['dhcp-range']));
  openForm({
    title: cur ? `Edit ${S.subnetCidr(cur)}` : `Add a subnet to ${vnet}`, ok: cur ? 'Save' : 'Add subnet', intro: WAITS,
    warn: (v) => (v.ranges?.trim() && zone && !zone.dhcp ? `Zone ${zone.zone} doesn't hand out addresses, so the ranges do nothing until DHCP is on there.` : undefined),
    fields: [
      ...(cur ? [] : [{ k: 'subnet', label: 'Network', req: true, placeholder: '10.0.0.0/24', check: S.cidrCheck }]),
      { k: 'gateway', label: 'Gateway', def: cur?.gateway ?? '', placeholder: '10.0.0.1', check: S.ipCheck, help: 'The nodes take this address in the network' },
      { k: 'snat', label: "Guests reach other networks through the node's address (SNAT)", type: 'check', def: on(cur?.snat) ? '1' : '' },
      { k: 'ranges', label: 'Addresses to hand out (DHCP)', type: 'textarea', def: ranges, placeholder: '10.0.0.100-10.0.0.200', check: S.rangesCheck, help: 'One range per line' },
      { k: 'dhcp-dns-server', label: 'DNS server for guests', def: cur?.['dhcp-dns-server'] ?? '', check: S.ipCheck, more: true },
      { k: 'dnszoneprefix', label: 'DNS name prefix', def: cur?.dnszoneprefix ?? '', more: true, help: 'Names become guest.prefix.domain' },
    ],
    submit: async (v) => {
      const want = { gateway: v.gateway.trim(), snat: v.snat ? 1 : on(cur?.snat) ? 0 : undefined, 'dhcp-range': S.parseRanges(v.ranges) ?? [], 'dhcp-dns-server': v['dhcp-dns-server'].trim(), dnszoneprefix: v.dnszoneprefix.trim() };
      if (cur) await write('PUT', `${SDN}/vnets/${enc(vnet)}/subnets/${enc(cur.subnet)}`, params(want, cur));
      else await write('POST', `${SDN}/vnets/${enc(vnet)}/subnets`, { subnet: v.subnet.trim(), type: 'subnet', ...params(want, null) });
    },
  });
}
export const delSubnet = (vnet: string, s: any) => remove({ what: 'subnet', name: S.subnetCidr(s), path: `${SDN}/vnets/${enc(vnet)}/subnets/${enc(s.subnet)}`, body: 'Proxmox refuses while addresses in it are in use. The nodes keep it until you apply.' });

/** The firewall settings of a virtual network. Unlike the rest of SDN, these work at once. */
export const vnetFwForm = (vnet: string, o: any) => openForm({
  title: `Firewall options of ${vnet}`, ok: 'Save', intro: 'This firewall only works on nodes that use the newer (nftables) firewall. Changes take effect right away.',
  fields: [
    { k: 'enable', label: 'On', type: 'check', def: on(o.enable) ? '1' : '' },
    { k: 'policy_forward', label: 'Traffic no rule matches', type: 'select', def: o.policy_forward ?? 'ACCEPT', options: [['ACCEPT', 'Allow'], ['DROP', 'Block']] },
    { k: 'log_level_forward', label: 'Log it', type: 'select', def: o.log_level_forward ?? 'nolog', options: ['nolog', 'emerg', 'alert', 'crit', 'err', 'warning', 'notice', 'info', 'debug'].map((x) => [x, x === 'nolog' ? 'no' : x] as Opt) },
  ],
  submit: async (v) => { await write('PUT', `${SDN}/vnets/${enc(vnet)}/firewall/options`, { enable: v.enable ? 1 : 0, policy_forward: v.policy_forward, log_level_forward: v.log_level_forward }); },
});

// ---- controllers --------------------------------------------------------------------------

export async function controllerForm(c?: any) {
  const [fab, maps] = await Promise.all([opt<any>(`${SDN}/fabrics/all?pending=1`), listOf('route-maps')]);
  const cur = c ? next(c) : null, d = (k: string) => (cur?.[k] == null ? '' : String(cur[k])), tick = (k: string) => (on(cur?.[k]) ? '1' : '');
  const is = (...t: string[]) => (v: Vals) => t.includes(cur?.type ?? v.type);
  const fabs: Opt[] = (fab?.fabrics ?? []).map(next).map((f: any) => [f.id, f.id]);
  const mapIds: Opt[] = [...new Set(maps.map((m) => m['route-map-id'] as string))].map((m) => [m, m]);
  const mode = d('bgp-mode');
  const bgpFab = (fab?.fabrics ?? []).filter((f: any) => S.stateOf(f) !== 'deleted').map(next).find((f: any) => f.protocol === 'bgp')?.id;
  openForm({
    title: cur ? `Edit controller ${cur.controller}` : 'Add a controller', ok: cur ? 'Save' : 'Add controller',
    intro: `Controllers exchange routes. EVPN zones need an EVPN one; BGP and IS-IS ones connect a node to an outside router. ${WAITS}`,
    warn: (v) => (!cur && v.type === 'bgp' && bgpFab ? `Proxmox refuses a BGP controller while there is a BGP fabric (${bgpFab}).` : undefined),
    fields: [
      ...(cur ? [] : [{ k: 'type', label: 'Type', type: 'select' as const, options: [['evpn', 'EVPN'], ['bgp', 'BGP (one node)'], ['isis', 'IS-IS (one node)']] as Opt[] },
        { k: 'controller', label: 'Name', req: true, show: is('evpn'), check: S.longIdCheck },
        { k: 'node', label: 'Node', type: 'select' as const, show: is('bgp', 'isis'), options: nodes().map((n) => [n.node!, n.node!] as Opt) }]),
      { k: 'asn', label: 'AS number', def: d('asn'), show: is('evpn', 'bgp'), req: true, check: num(1, 4294967295), placeholder: '65000', help: '64512 to 65534 are for private use' },
      { k: 'fabric', label: 'Reach the nodes through', type: 'select', def: d('fabric'), show: is('evpn'), options: chosen(d('fabric'), fabs, 'addresses below') },
      { k: 'peers', label: 'Peer addresses', def: words(cur?.peers).join(', '), show: (v) => is('bgp')(v) || (is('evpn')(v) && !v.fabric), req: true, wide: true, check: S.ipsCheck, placeholder: '10.0.0.1, 10.0.0.2' },
      { k: 'ebgp', label: 'The peers have another AS number (eBGP)', type: 'check', def: tick('ebgp'), show: is('bgp') },
      { k: 'ebgp-multihop', label: 'Hops to the peers', def: d('ebgp-multihop'), show: is('evpn', 'bgp'), more: true, check: num(1, 255), placeholder: 'direct', help: 'For eBGP peers that aren\'t directly connected' },
      { k: 'loopback', label: 'Loopback interface', def: d('loopback'), show: is('bgp', 'isis'), more: true, placeholder: 'dummy1', help: 'Its address is used as the source of EVPN routes' },
      { k: 'bgp-multipath-as-path-relax', label: 'Share traffic over peers with different AS numbers', type: 'check', def: tick('bgp-multipath-as-path-relax'), show: is('bgp'), more: true },
      { k: 'isis-domain', label: 'IS-IS domain', def: d('isis-domain'), show: is('isis'), req: true },
      { k: 'isis-net', label: 'Network entity title', def: d('isis-net'), show: is('isis'), req: true, placeholder: '49.0001.1921.6800.1002.00', check: (x) => (/^[0-9a-f]{2}(\.[0-9a-f]{4}){3,8}\.[0-9a-f]{2}$/i.test(x) ? undefined : 'Like 49.0001.1921.6800.1002.00.') },
      { k: 'isis-ifaces', label: 'Interfaces', def: words(cur?.['isis-ifaces']).join(', '), show: is('isis'), req: true, placeholder: 'eno1, eno2' },
      { k: 'bgp-mode', label: 'Session type', type: 'select', def: ['internal', 'external'].includes(mode) ? mode : '', show: is('evpn'), more: true, options: [['', 'automatic'], ['internal', 'internal (iBGP)'], ['external', 'external (eBGP)']] },
      { k: 'peer-group-name', label: 'Peer group name', def: d('peer-group-name'), show: is('evpn'), more: true, placeholder: 'VTEP', help: 'Each extra controller on a node needs its own' },
      { k: 'route-map-in', label: 'Route map for incoming routes', type: 'select', def: d('route-map-in'), show: is('evpn'), more: true, options: chosen(d('route-map-in'), mapIds, 'none') },
      { k: 'route-map-out', label: 'Route map for outgoing routes', type: 'select', def: d('route-map-out'), show: is('evpn'), more: true, options: chosen(d('route-map-out'), mapIds, 'none') },
      ...nodeFields(cur?.nodes, 'runs it').map((f) => ({ ...f, more: true, show: (v: Vals) => is('evpn')(v) && (!f.show || f.show(v)) })),
    ],
    submit: async (v) => {
      const t = cur?.type ?? v.type;
      const flag = (k: string) => (v[k] ? 1 : on(cur?.[k]) ? 0 : undefined);
      const want: Record<string, string | number | undefined> =
        t === 'evpn' ? { asn: v.asn, fabric: v.fabric, peers: v.fabric ? '' : words(v.peers).join(','), 'ebgp-multihop': v['ebgp-multihop'], 'bgp-mode': v['bgp-mode'], 'peer-group-name': v['peer-group-name'], 'route-map-in': v['route-map-in'], 'route-map-out': v['route-map-out'], nodes: nodesValue(v) }
          : t === 'bgp' ? { asn: v.asn, peers: words(v.peers).join(','), ebgp: flag('ebgp'), 'ebgp-multihop': v['ebgp-multihop'], loopback: v.loopback, 'bgp-multipath-as-path-relax': flag('bgp-multipath-as-path-relax') }
            : { 'isis-domain': v['isis-domain'], 'isis-net': v['isis-net'], 'isis-ifaces': words(v['isis-ifaces']).join(','), loopback: v.loopback };
      if (cur) await write('PUT', `${SDN}/controllers/${enc(cur.controller)}`, params(want, cur));
      else await write('POST', `${SDN}/controllers`, { controller: t === 'evpn' ? v.controller : t + v.node, type: t, ...(t === 'evpn' ? {} : { node: v.node }), ...params(want, null) });
    },
  });
}
export const delController = (c: any) => remove({ what: 'controller', name: c.controller, path: `${SDN}/controllers/${enc(c.controller)}`, body: 'Proxmox refuses while a zone uses it. The nodes keep it until you apply.' });

// ---- fabrics ----------------------------------------------------------------------------------

const REDIST: [string, string][] = [['connected', 'networks the node is in'], ['static', 'fixed routes'], ['kernel', "the kernel's other routes"], ['bgp', 'routes from BGP']];
export async function fabricForm(f?: any) {
  const lists: Opt[] = (await listOf('prefix-lists')).map((p) => [p.id, p.id]);
  const cur = f ? next(f) : null, d = (k: string) => (cur?.[k] == null ? '' : String(cur[k])), tick = (k: string) => (on(cur?.[k]) ? '1' : '');
  const is = (...t: string[]) => (v: Vals) => t.includes(cur?.protocol ?? v.protocol);
  const red = [cur?.redistribute ?? []].flat();
  const redOf = (s: string) => red.find((r) => S.parseProps(r).source === s);
  openForm({
    title: cur ? `Edit fabric ${cur.id}` : 'Add a fabric', ok: cur ? 'Save' : 'Add fabric',
    intro: `A fabric lets the nodes find routes to each other over several links, for example a ring of direct cables. ${WAITS}`,
    fields: [
      ...(cur ? [] : [{ k: 'id', label: 'Name', req: true, check: S.idCheck }, { k: 'protocol', label: 'Protocol', type: 'select' as const, options: [['openfabric', 'OpenFabric (simplest)'], ['ospf', 'OSPF'], ['bgp', 'BGP'], ['wireguard', 'WireGuard (encrypted)']] as Opt[] }]),
      { k: 'ip_prefix', label: 'IPv4 range', def: d('ip_prefix'), show: is('openfabric', 'ospf', 'bgp', 'isis'), check: S.cidr4Check, placeholder: '10.10.10.0/24', help: 'Each node gets one address from it' },
      { k: 'ip6_prefix', label: 'IPv6 range', def: d('ip6_prefix'), show: is('openfabric', 'bgp', 'isis'), check: S.cidr6Check, placeholder: 'fd00:10::/64' },
      { k: 'area', label: 'Area', def: d('area') || '0', show: is('ospf'), req: true, check: (x) => (/^\d+$/.test(x) || !S.ip4Check(x) ? undefined : 'A number, or written like 0.0.0.0.') },
      { k: 'persistent_keepalive', label: 'Keepalive', unit: 's', def: d('persistent_keepalive'), show: is('wireguard'), check: num(0, 65535), placeholder: 'off', help: '25 helps behind NAT' },
      { k: 'bfd', label: 'Notice a dead link quickly (BFD)', type: 'check', def: tick('bfd'), show: is('bgp') },
      { k: 'hello_interval', label: 'Hello interval', unit: 's', def: d('hello_interval'), show: is('openfabric', 'isis'), more: true, check: num(1, 600), placeholder: '3' },
      { k: 'csnp_interval', label: 'CSNP interval', unit: 's', def: d('csnp_interval'), show: is('openfabric', 'isis'), more: true, check: num(1, 600), placeholder: '10' },
      { k: 'route_filter', label: 'Only take routes in prefix list', type: 'select', def: d('route_filter'), show: is('openfabric', 'ospf', 'bgp', 'isis'), more: true, options: chosen(d('route_filter'), lists, "the fabric's own range") },
      ...REDIST.map(([s, l]) => ({ k: 'r_' + s, label: `Also announce ${l}`, type: 'check' as const, def: redOf(s) ? '1' : '', show: is('ospf'), more: true })),
    ],
    submit: async (v) => {
      const p = cur?.protocol ?? v.protocol;
      if (p !== 'wireguard' && !v.ip_prefix && !v.ip6_prefix) throw new Error('Give it an IPv4 range' + (p === 'ospf' ? '.' : ', an IPv6 range, or both.'));
      const want: Record<string, string | number | string[] | undefined> = p === 'wireguard' ? { persistent_keepalive: v.persistent_keepalive } : { ip_prefix: v.ip_prefix, route_filter: v.route_filter };
      if (p === 'openfabric' || p === 'bgp' || p === 'isis') want.ip6_prefix = v.ip6_prefix;
      if (p === 'openfabric' || p === 'isis') Object.assign(want, { hello_interval: v.hello_interval, csnp_interval: v.csnp_interval });
      if (p === 'bgp') want.bfd = v.bfd ? 1 : on(cur?.bfd) ? 0 : undefined;
      if (p === 'ospf') Object.assign(want, { area: v.area, redistribute: [...REDIST.filter(([s]) => v['r_' + s]).map(([s]) => (redOf(s) ? S.raw(redOf(s)) : `source=${s}`)), ...red.filter((r) => !REDIST.some(([s]) => s === S.parseProps(r).source)).map(S.raw)] });
      if (cur) await write('PUT', `${SDN}/fabrics/fabric/${enc(cur.id)}`, { protocol: p, ...params(want, cur, 'list') });
      else await write('POST', `${SDN}/fabrics/fabric`, { id: v.id, protocol: p, ...params(want, null) });
    },
  });
}
export const delFabric = (f: any, members: number) => remove({ what: 'fabric', name: f.id, path: `${SDN}/fabrics/fabric/${enc(f.id)}`, typed: members > 0, body: `${members ? `Its ${members} member${members === 1 ? '' : 's'} may have to go first. ` : ''}The nodes keep it until you apply. Anything that reaches the nodes through it then stops working.` });

const nodePath = (f: string, n?: string) => `${SDN}/fabrics/node/${enc(f)}${n ? `/${enc(n)}` : ''}`;
const ports = async (node: string): Promise<any[]> => ((await opt<any[]>(`/nodes/${node}/network`)) ?? []).filter((i) => ['eth', 'bond', 'vlan', 'bridge', 'OVSBond', 'OVSIntPort'].includes(i.type));

/** WireGuard and BGP members have a role, which Proxmox wants with every change, also of other settings. */
const roleOf = (protocol: string, m: any): { role?: string } => (protocol === 'wireguard' || protocol === 'bgp' ? { role: m.role ?? 'internal' } : {});

/** Add a node to a fabric, or change its address and the ports it uses. */
export async function fabricNodeForm(fabric: any, members: any[], m?: any) {
  const f = next(fabric), cur = m ? next(m) : null, p: string = f.protocol, wg = p === 'wireguard';
  const free = nodes().filter((n) => !members.some((x) => x.node_id === n.node));
  const names = cur ? [cur.node_id] : free.map((n) => n.node!);
  const per = wg ? [] : await Promise.all(names.map(async (n) => [n, await ports(n)] as const));
  const old = [cur?.interfaces ?? []].flat(), oldP = old.map(S.parseProps);
  const a = S.ifaceAddr(p);
  const ofNode = (n: string) => { const l = (per.find(([x]) => x === n)?.[1] ?? []).map((i) => i.iface as string); return [...l, ...oldP.map((o) => o.name).filter((x) => !l.includes(x))]; };
  const all = [...new Set(names.flatMap(ofNode))];
  const has = (i: string) => (v: Vals) => ofNode(cur?.node_id ?? v.node_id).includes(i);
  const ext = (v: Vals) => (cur ? cur.role === 'external' : v.role === 'external');
  if (!cur && !free.length && !wg) return void ask({ level: 'block', title: `Every node is already in ${f.id}`, body: 'Edit one in the list instead.' });
  openForm({
    title: cur ? `Edit ${cur.node_id} in ${f.id}` : `Add to fabric ${f.id}`, ok: cur ? 'Save' : 'Add', intro: wg ? `${WAITS} Add its WireGuard interfaces afterwards, from the list.` : WAITS,
    warn: (v) => (!wg && all.some((i) => v['if_' + i] && has(i)(v) && (per.find(([n]) => n === (cur?.node_id ?? v.node_id))?.[1].find((x) => x.iface === i)?.cidr) && v['ip_' + i]?.trim()) ? 'A ticked port already has an address of its own. Giving it one here can clash with it.' : undefined),
    fields: [
      ...(cur ? [] : [
        ...(wg ? [{ k: 'role', label: 'What', type: 'select' as const, options: [...(free.length ? [['internal', 'A node of this cluster']] : []), ['external', 'Something else, like a router or phone']] as Opt[] }] : []),
        { k: 'node_id', label: 'Node', type: 'select' as const, options: free.map((n) => [n.node!, n.node!] as Opt), show: (v: Vals) => !wg || !ext(v) },
        ...(wg ? [{ k: 'ext_id', label: 'Name', req: true, show: ext, check: (x: string) => (/^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(x) ? undefined : 'Letters, digits and - only.') }] : []),
      ]),
      { k: 'ip', label: 'IPv4 address', def: cur?.ip ?? '', show: () => !wg && !!f.ip_prefix, req: true, check: S.ip4Check, help: f.ip_prefix ? `From ${f.ip_prefix}` : undefined },
      { k: 'ip6', label: 'IPv6 address', def: cur?.ip6 ?? '', show: () => !wg && !!f.ip6_prefix, req: true, check: S.ip6Check, help: f.ip6_prefix ? `From ${f.ip6_prefix}` : undefined },
      ...(p === 'bgp' ? [{ k: 'asn', label: 'AS number', def: cur?.asn ? String(cur.asn) : '', req: true, check: num(1, 4294967295), placeholder: '65001' }] : []),
      ...(wg ? [
        { k: 'public_key', label: 'Public key', def: cur?.public_key ?? '', req: true, wide: true, show: ext, check: (x: string) => (/^[A-Za-z0-9+/]{43}=$/.test(x.trim()) ? undefined : 'A WireGuard public key: 44 characters, ending in =.') },
        { k: 'endpoint', label: 'Address others reach it at', def: cur?.endpoint ?? '', placeholder: 'vpn.example.com:51820', help: 'With a port for something outside the cluster' },
        { k: 'allowed_ips', label: 'Networks behind it', def: words(cur?.allowed_ips).join(', '), check: S.cidrsCheck, placeholder: '10.20.0.0/24', wide: true },
      ] : []),
      ...all.flatMap((i): Field[] => {
        const o = oldP.find((x) => x.name === i);
        return [
          { k: 'if_' + i, label: `Use ${i}`, type: 'check', def: o ? '1' : '', show: has(i) },
          ...(a.ip && f.ip_prefix ? [{ k: 'ip_' + i, label: `${i}: IPv4 address`, def: o?.ip ?? '', placeholder: 'none needed', help: 'With its prefix, like 10.0.1.1/31', check: S.cidr4Check, show: (v: Vals) => has(i)(v) && !!v['if_' + i] }] : []),
          ...(a.ip6 && f.ip6_prefix ? [{ k: 'ip6_' + i, label: `${i}: IPv6 address`, def: o?.ip6 ?? '', placeholder: 'none needed', check: S.cidr6Check, show: (v: Vals) => has(i)(v) && !!v['if_' + i] }] : []),
        ];
      }),
    ],
    submit: async (v) => {
      const x = ext(v), id = cur?.node_id ?? (x ? v.ext_id : v.node_id);
      if (!cur && members.some((k) => k.node_id === id)) throw new Error(`${id} is already in this fabric.`);
      const want: Record<string, string | string[] | undefined> = wg
        ? { endpoint: v.endpoint.trim(), allowed_ips: words(v.allowed_ips), ...(x ? { public_key: v.public_key.trim() } : {}) }
        : { ip: v.ip?.trim(), ip6: v.ip6?.trim(), interfaces: S.fabricIfaces(v, ofNode(id), p, old), ...(p === 'bgp' ? { asn: v.asn } : {}) };
      if (cur) await write('PUT', nodePath(f.id, id), { protocol: p, ...roleOf(p, cur), ...params(want, cur, 'list') });
      else await write('POST', nodePath(f.id), { node_id: id, protocol: p, ...roleOf(p, { role: x ? 'external' : 'internal' }), ...params(want, null) });
    },
  });
}
export const delFabricNode = (f: string, m: any) => remove({ what: '', name: `${m.node_id} from ${f}`, path: nodePath(f, m.node_id), body: 'The node keeps its routes until you apply. Anything that reaches it only through this fabric is then cut off.' });

/** Add or change one WireGuard interface of a node, and pick who it talks to. */
export function wgIfaceForm(fabric: any, members: any[], m: any, name?: string) {
  const f = next(fabric), node = next(m);
  const ifs = [node.interfaces ?? []].flat().map(S.parseProps);
  const cur = ifs.find((i) => i.name === name);
  const mine = [node.peers ?? []].flat().map(S.parseProps).filter((p) => p.iface === name);
  const others = members.map(next).filter((x) => x.node_id !== node.node_id).flatMap((x): S.Props[] => (x.role === 'external' ? [{ type: 'external', node: x.node_id }] : [x.interfaces ?? []].flat().map(S.parseProps).map((i) => ({ type: 'internal', node: x.node_id, node_iface: i.name }))));
  const peers = [...others, ...mine.filter((p) => !others.some((o) => S.peerKey(o) === S.peerKey(p)))];
  openForm({
    title: cur ? `Edit ${name} on ${node.node_id}` : `Add a WireGuard interface to ${node.node_id}`, ok: cur ? 'Save' : 'Add interface',
    intro: `The node makes the keys itself. Tick the peer on both sides. ${WAITS}`,
    fields: [
      ...(cur ? [] : [{ k: 'name', label: 'Name', req: true, def: `wg${ifs.length}`, check: (x: string) => (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,7}$/.test(x) ? '1 to 8 letters or digits.' : ifs.some((i) => i.name === x) ? `${x} is already there.` : undefined) }]),
      { k: 'listen_port', label: 'UDP port', def: cur?.listen_port ?? '51820', req: true, check: num(1, 65535) },
      { k: 'ip', label: 'IPv4 address', def: cur?.ip ?? '', placeholder: '10.20.0.1/24', check: S.cidr4Check },
      { k: 'ip6', label: 'IPv6 address', def: cur?.ip6 ?? '', placeholder: 'fd00:20::1/64', check: S.cidr6Check },
      { k: 'mtu', label: 'MTU', def: cur ? cur.mtu ?? '' : '1420', check: num(1280, 65535), more: true, help: '80 less than the network under it' },
      ...peers.map((p) => ({ k: 'p_' + S.peerKey(p), label: `Talks to ${p.node}${p.node_iface ? ` (${p.node_iface})` : ''}`, type: 'check' as const, def: mine.some((x) => S.peerKey(x) === S.peerKey(p)) ? '1' : '' })),
    ],
    submit: async (v) => {
      const r = S.wgIface(node, cur ? name! : v.name, { listen_port: v.listen_port, ip: v.ip.trim(), ip6: v.ip6.trim(), mtu: v.mtu }, peers.filter((p) => v['p_' + S.peerKey(p)]));
      await write('PUT', nodePath(f.id, node.node_id), { protocol: 'wireguard', ...roleOf('wireguard', node), ...params(r, node, 'list') });
    },
  });
}
export async function delWgIface(f: string, m: any, name: string) {
  const node = next(m), r = S.wgIface(node, name, null, []);
  return remove({ what: 'WireGuard interface', name: `${name} on ${node.node_id}`, path: nodePath(f, node.node_id), method: 'PUT', params: { protocol: 'wireguard', ...roleOf('wireguard', node), ...params(r, node, 'list') }, body: 'Its key goes too, so adding it again makes a new one. Other nodes still list it as a peer until you change them.' });
}

// ---- route maps -----------------------------------------------------------------------------------

/** Rows of "what, value" where the next row shows up once this one is used. */
function lineFields(pre: string, first: string, defs: Record<string, S.KeyDef>, cur: S.Props[], lists: Opt[]): Field[] {
  const n = Math.min(Object.keys(defs).length, Math.max(4, cur.length + 2));
  const keys: Opt[] = [['', 'nothing more'], ...Object.entries(defs).map(([k, d]) => [k, d.label] as Opt), ...cur.filter((c) => !defs[c.key]).map((c) => [c.key, c.key] as Opt)];
  return Array.from({ length: n }, (_, i): Field[] => {
    const c = cur[i], shown = (v: Vals) => i === 0 || !!v[`${pre}${i - 1}`], kind = (v: Vals) => defs[v[`${pre}${i}`]]?.kind ?? (v[`${pre}${i}`] ? 'text' : 'none');
    return [
      { k: `${pre}${i}`, label: i ? 'and' : first, type: 'select', def: c?.key ?? '', options: i ? keys : [['', 'anything'], ...keys.slice(1)].map((o) => (o[0] === '' && pre === 's' ? ['', 'nothing'] : o)) as Opt[], show: shown },
      { k: `${pre}${i}_v`, label: 'Value', def: c?.value ?? '', req: true, show: (v) => shown(v) && !['none', 'prefix-list', 'route-type'].includes(kind(v)), check: (x, v) => S.valueCheck(kind(v), x) },
      { k: `${pre}${i}_l`, label: 'Prefix list', type: 'select', req: true, def: c?.value ?? '', options: chosen(defs[c?.key]?.kind === 'prefix-list' ? c.value : '', lists), show: (v) => shown(v) && kind(v) === 'prefix-list' },
      { k: `${pre}${i}_t`, label: 'Route type', type: 'select', def: c?.value ?? '', options: Object.entries(S.ROUTE_TYPES), show: (v) => shown(v) && kind(v) === 'route-type' },
    ];
  }).flat();
}
function lineValues(pre: string, defs: Record<string, S.KeyDef>, v: Vals): string[] {
  const out: string[] = [], seen = new Set<string>();
  for (let i = 0; v[`${pre}${i}`]; i++) {
    const k = v[`${pre}${i}`], kind = defs[k]?.kind ?? 'text';
    if (seen.has(k)) throw new Error(`"${defs[k]?.label ?? k}" is there twice.`);
    seen.add(k);
    out.push(S.printProps({ key: k, value: kind === 'none' ? '' : v[`${pre}${i}_${kind === 'prefix-list' ? 'l' : kind === 'route-type' ? 't' : 'v'}`]?.trim() }));
  }
  return out;
}
const entryPath = (e: any) => `${SDN}/route-maps/entries/${enc(e['route-map-id'])}/entry/${e.order}`;
export async function routeMapForm(entries: any[], e?: any, id?: string) {
  const lists: Opt[] = (await listOf('prefix-lists')).map((p) => [p.id, p.id]);
  const cur = e ? next(e) : null;
  const ids = [...new Set(entries.map((x) => x['route-map-id'] as string))];
  const same = entries.filter((x) => x['route-map-id'] === id).map((x) => +x.order);
  const exit = S.parseProps(cur?.['exit-action']);
  const lines = (x: unknown) => [x ?? []].flat().map(S.parseProps);
  openForm({
    title: cur ? `Edit entry ${cur.order} of ${cur['route-map-id']}` : id ? `Add an entry to ${id}` : 'Add a route map', ok: cur ? 'Save' : 'Add entry',
    intro: `A route map is tried entry by entry, lowest number first. The first entry that fits decides, and a route that fits none is refused. ${WAITS}`,
    fields: [
      ...(cur ? [] : [{ k: 'id', label: 'Route map', req: true, def: id ?? '', check: S.listIdCheck }, { k: 'order', label: 'Order', req: true, def: String(same.length ? Math.max(...same) + 10 : 10), check: num(0, 65535) }]),
      { k: 'action', label: 'Do', type: 'select', def: cur?.action ?? 'permit', options: [['permit', 'Take the route'], ['deny', 'Refuse the route']], wide: true },
      ...lineFields('m', 'When', S.MATCH, lines(cur?.match), lists),
      ...lineFields('s', 'Change', S.SET, lines(cur?.set), lists),
      { k: 'call', label: 'Also run route map', type: 'select', def: cur?.call ?? '', options: chosen(cur?.call ?? '', ids.filter((x) => x !== (cur?.['route-map-id'] ?? id)).map((x) => [x, x]), 'none'), more: true },
      { k: 'exit', label: 'After it fits', type: 'select', def: exit.key ?? '', options: [['', 'stop'], ['on-match-next', 'try the next entry too'], ['on-match-goto', 'go on at entry…'], ['continue', 'continue at entry…']], more: true },
      { k: 'exit_v', label: 'Entry number', def: exit.value ?? '', show: (v) => v.exit === 'on-match-goto' || v.exit === 'continue', req: true, check: num(0, 65535), more: true },
    ],
    submit: async (v) => {
      const want = { action: v.action, match: lineValues('m', S.MATCH, v), set: lineValues('s', S.SET, v), call: v.call, 'exit-action': v.exit ? S.printProps({ key: v.exit, value: v.exit_v }) : '' };
      if (cur) await write('PUT', entryPath(cur), params(want, cur, 'list'));
      else await write('POST', `${SDN}/route-maps/entries`, { 'route-map-id': v.id, order: v.order, ...params(want, null) });
    },
  });
}
export const delRouteMapEntry = (e: any) => remove({ what: 'entry', name: `${e.order} of ${e['route-map-id']}`, path: entryPath(e), body: 'Deleting the last entry deletes the route map. The nodes keep it until you apply.' });

// ---- prefix lists -----------------------------------------------------------------------------------

export const addPrefixList = () => openForm({
  title: 'Add a prefix list', ok: 'Add list', intro: `A list of networks that route maps and fabrics can refer to. ${WAITS}`,
  fields: [{ k: 'id', label: 'Name', req: true, check: S.listIdCheck }, ...entryFields()],
  submit: async (v) => { await write('POST', `${SDN}/prefix-lists`, { id: v.id, entries: [S.prefixEntry(v as any)] }); },
});
function entryFields(c: S.Props = {}): Field[] {
  return [
    { k: 'action', label: 'Do', type: 'select', def: c.action ?? 'permit', options: [['permit', 'Take'], ['deny', 'Leave out']] },
    { k: 'prefix', label: 'Network', def: c.prefix ?? '', req: true, check: S.cidrCheck, placeholder: '10.0.0.0/8' },
    { k: 'ge', label: 'Inside it, from length', def: c.ge ?? '', placeholder: 'exactly this network', check: (x, v) => S.lengthCheck(x, v.prefix ?? '') },
    { k: 'le', label: 'to length', def: c.le ?? '', placeholder: 'exactly this network', check: (x, v) => S.lengthCheck(x, v.prefix ?? '') ?? (v.ge && +x < +v.ge ? 'Not smaller than the first length.' : undefined) },
  ];
}
const entriesOf = (p: any): unknown[] => [next(p).entries ?? []].flat();
const saveEntries = (p: any, l: string[]) => write('PUT', `${SDN}/prefix-lists/${enc(p.id)}`, params({ entries: l }, next(p), 'list'));
/** Add an entry to a prefix list, or change the one at `i`. */
export const prefixEntryForm = (p: any, i?: number) => {
  const l = entriesOf(p), cur = i === undefined ? undefined : l[i];
  openForm({
    title: cur ? `Edit an entry of ${p.id}` : `Add to ${p.id}`, ok: cur ? 'Save' : 'Add entry', intro: `The first entry that fits decides; anything else is left out. ${WAITS}`, fields: entryFields(S.parseProps(cur)),
    submit: async (v) => { const e = S.prefixEntry(v as any, cur); await saveEntries(p, cur ? l.map((x, j) => (j === i ? e : S.raw(x))) : [...l.map(S.raw), e]); },
  });
};
export const delPrefixEntry = (p: any, ...is: number[]) => {
  const l = entriesOf(p);
  return remove({ what: '', name: `${is.map((i) => `“${S.prefixText(l[i])}”`).join(', ')} from ${p.id}`, path: `${SDN}/prefix-lists/${enc(p.id)}`, method: 'PUT', params: params({ entries: l.filter((_, j) => !is.includes(j)).map(S.raw) }, next(p), 'list'), body: 'The nodes keep it until you apply.' });
};
export const delPrefixList = (p: any) => remove({ what: 'prefix list', name: p.id, path: `${SDN}/prefix-lists/${enc(p.id)}`, body: 'Proxmox refuses while a route map or fabric uses it. The nodes keep it until you apply.' });

// ---- IPAM, DNS and addresses ---------------------------------------------------------------------------

const KEEP = 'Leave empty to keep the one saved now';
export const ipamForm = (i?: any) => openForm({
  title: i ? `Edit ${i.ipam}` : 'Add an address service', ok: i ? 'Save' : 'Add', intro: 'Keeps track of which guest has which address, in place of Proxmox itself. Proxmox connects to it when you save.',
  fields: [
    ...(i ? [] : [{ k: 'ipam', label: 'Name', req: true, check: S.longIdCheck }, { k: 'type', label: 'Type', type: 'select' as const, options: [['netbox', 'NetBox'], ['phpipam', 'phpIPAM']] as Opt[] }]),
    { k: 'url', label: 'API address', def: i?.url ?? '', req: true, wide: true, placeholder: 'https://netbox.example.com/api', check: (x) => (/^https?:\/\/\S+$/.test(x) ? undefined : 'A web address, like https://netbox.example.com/api.') },
    { k: 'token', label: 'Token', type: 'password', req: !i, help: i ? KEEP : undefined },
    { k: 'section', label: 'Section ID', def: i?.section != null ? String(i.section) : '', req: true, show: (v) => (i?.type ?? v.type) === 'phpipam', check: num(0) },
    { k: 'fingerprint', label: 'Certificate fingerprint', def: i?.fingerprint ?? '', more: true, wide: true, help: 'For a certificate the nodes don\'t trust' },
  ],
  submit: async (v) => {
    const want = { url: v.url, token: v.token || undefined, section: (i?.type ?? v.type) === 'phpipam' ? v.section : undefined, fingerprint: v.fingerprint.trim() };
    if (i) await write('PUT', `${SDN}/ipams/${enc(i.ipam)}`, params(want, i));
    else await write('POST', `${SDN}/ipams`, { ipam: v.ipam, type: v.type, ...params(want, null) });
  },
});
export const delIpam = (i: any) => remove({ what: 'address service', name: i.ipam, path: `${SDN}/ipams/${enc(i.ipam)}`, body: 'Proxmox refuses while a zone uses it. Nothing is deleted on the service itself.' });
export const dnsForm = (x?: any) => openForm({
  title: x ? `Edit ${x.dns}` : 'Add a DNS service', ok: x ? 'Save' : 'Add', intro: 'Gives guests a name in a PowerDNS server when they get an address. Choose it in a zone afterwards.',
  fields: [
    ...(x ? [] : [{ k: 'dns', label: 'Name', req: true, check: S.longIdCheck }]),
    { k: 'url', label: 'API address', def: x?.url ?? '', req: true, wide: true, placeholder: 'http://powerdns.example.com:8081/api/v1/servers/localhost', check: (u) => (/^https?:\/\/\S+$/.test(u) ? undefined : 'A web address.') },
    { k: 'key', label: 'API key', type: 'password', req: !x, help: x ? KEEP : undefined },
    { k: 'ttl', label: 'Lifetime of names', unit: 's', def: x?.ttl != null ? String(x.ttl) : '', check: num(1), placeholder: "the server's" },
    { k: 'fingerprint', label: 'Certificate fingerprint', def: x?.fingerprint ?? '', more: true, wide: true },
  ],
  submit: async (v) => {
    const want = { url: v.url, key: v.key || undefined, ttl: v.ttl, fingerprint: v.fingerprint.trim() };
    if (x) await write('PUT', `${SDN}/dns/${enc(x.dns)}`, params(want, x));
    else await write('POST', `${SDN}/dns`, { dns: v.dns, type: 'powerdns', ...params(want, null) });
  },
});
export const delDns = (x: any) => remove({ what: 'DNS service', name: x.dns, path: `${SDN}/dns/${enc(x.dns)}`, body: 'Proxmox refuses while a zone uses it. Names on the server itself stay.' });

/** Reserve an address in a virtual network, or change the one a guest has. */
export async function addressForm(a?: any) {
  const vnets = a ? [] : await listOf('vnets');
  openForm({
    title: a ? `Change the address of ${a.hostname || a.mac}` : 'Reserve an address', ok: a ? 'Save' : 'Reserve',
    intro: a ? 'The guest gets the new address the next time it asks for one.' : 'A device with this MAC address always gets this address from DHCP.',
    fields: [
      ...(a ? [] : [{ k: 'vnet', label: 'Virtual network', type: 'select' as const, req: true, options: vnets.map((v) => [v.vnet, v.alias ? `${v.vnet} · ${v.alias}` : v.vnet] as Opt) }, { k: 'mac', label: 'MAC address', req: true, check: S.macCheck }]),
      { k: 'ip', label: 'Address', def: a?.ip ?? '', req: true, check: S.ipCheck },
    ],
    submit: async (v) => {
      if (a) await write('PUT', `${SDN}/vnets/${enc(a.vnet)}/ips`, params({ zone: a.zone, mac: a.mac, ip: v.ip.trim(), vmid: a.vmid }, null));
      else await write('POST', `${SDN}/vnets/${enc(v.vnet)}/ips`, { zone: vnets.find((x) => x.vnet === v.vnet)?.zone ?? '', mac: v.mac.trim(), ip: v.ip.trim() });
    },
  });
}
export const delAddress = (a: any) => remove({ what: 'the reservation of', name: a.ip, path: `${SDN}/vnets/${enc(a.vnet)}/ips?${new URLSearchParams({ zone: a.zone, ip: a.ip, ...(a.mac ? { mac: a.mac } : {}) })}`, body: a.vmid ? 'The guest may get another address the next time it asks.' : 'The address can be given to another device.' });

