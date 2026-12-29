<script lang="ts">
  // Addresses handed out in SDN networks, and the outside services that can
  // keep track of them (IPAM) or give guests names (DNS).
  import { ListTile, Page } from '../../tiles';
  import { need, needSome } from '../../../lib/rights.svelte';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { guests } from '../../../lib/cluster.svelte';
  import { SDN } from '../../../lib/sdn';
  import { addressForm, delAddress, ipamForm, delIpam, dnsForm, delDns } from '../../../lib/sdnforms';

  let ips = $state<any[] | null>(null);
  let failed = $state(false);
  let ipams = $state<any[]>([]);
  let dns = $state<any[]>([]);
  const TYPE: Record<string, string> = { pve: 'Proxmox itself', netbox: 'NetBox', phpipam: 'phpIPAM', powerdns: 'PowerDNS' };

  $effect(() => live(async () => {
    const [a, i, d] = await Promise.all([kept<any[]>(`${SDN}/ipams/pve/status`), kept<any[]>(`${SDN}/ipams`), kept<any[]>(`${SDN}/dns`)]);
    failed = !a; ips = a ?? []; ipams = i ?? []; dns = d ?? [];
  }));
  const num = (ip: string) => ip.split('.').map((x) => x.padStart(3, '0')).join('.');
</script>

<Page title="IP addresses" sub="Addresses Proxmox handed out in SDN networks. Changes here work right away." buttons={[{ label: '+ Reserve an address', run: () => addressForm(), no: needSome('SDN.Allocate'), look: 'main' }]}>
  <ListTile title="Addresses" rows={ips} key={(a) => `${a.zone}/${a.vnet}/${a.ip}/${a.mac}`} error={failed ? "Couldn't read the addresses." : ''} cols={[
    { label: 'Address', get: (a) => a.ip, sort: (a) => num(String(a.ip ?? '')) },
    { label: 'For', get: (a) => (a.gateway ? 'gateway' : a.vmid && guests().some((g) => String(g.vmid) === String(a.vmid)) ? { obj: { vmid: a.vmid }, id: true } : a.vmid ? `${a.hostname ?? 'guest'} (${a.vmid})` : a.hostname || 'reserved'), search: true },
    { label: 'Network', get: (a) => a.vnet, search: true },
    { label: 'Zone', get: (a) => a.zone, search: true },
    { label: 'MAC address', get: (a) => a.mac, search: true },
  ]} filters={[['Guests', (a) => !!a.vmid], ['Reserved', (a) => !a.vmid && !a.gateway]]}
    acts={(a) => !a.gateway && a.vnet && { no: need('SDN.Allocate', `/sdn/zones/${a.zone}/${a.vnet}`), label: a.ip, edit: a.mac ? () => addressForm(a) : undefined, del: () => delAddress(a) }}
    empty={{ title: `No addresses${need('SDN.Audit|SDN.Allocate', '/sdn/zones') ? ' that you can see' : ''}`, text: 'They show up once a guest joins a virtual network whose zone hands out addresses.' }} />
  <ListTile title="Address services (IPAM)" what="the address services" path="{SDN}/ipams" rows={ips && ipams} key={(i) => i.ipam} pick={false} buttons={[{ label: '+ Address service', run: () => ipamForm(), no: need('SDN.Allocate', '/sdn/ipams') }]} cols={[
    { label: 'Name', get: (i) => i.ipam }, { label: 'Type', get: (i) => TYPE[i.type] ?? i.type },
  ]} acts={(i) => i.type !== 'pve' && { no: need('SDN.Allocate', '/sdn/ipams'), label: i.ipam, edit: () => ipamForm(i), del: () => delIpam(i) }}
    empty={{ title: `No address services${need('SDN.Audit|SDN.Allocate', '/sdn/ipams') ? ' that you can see' : ''}` }} />
  <ListTile title="DNS services" what="the DNS services" path="{SDN}/dns" rows={ips && dns} key={(d) => d.dns} pick={false} buttons={[{ label: '+ DNS service', run: () => dnsForm(), no: need('SDN.Allocate', '/sdn/dns') }]} cols={[
    { label: 'Name', get: (d) => d.dns }, { label: 'Type', get: (d) => TYPE[d.type] ?? d.type },
  ]} acts={(d) => ({ no: need('SDN.Allocate', '/sdn/dns'), label: d.dns, edit: () => dnsForm(d), del: () => delDns(d) })}
    empty={{ title: `No DNS services${need('SDN.Audit|SDN.Allocate', '/sdn/dns') ? ' that you can see' : ''}`, text: 'One gives guests names in your PowerDNS server.' }} />
</Page>
