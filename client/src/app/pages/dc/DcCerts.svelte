<script lang="ts">
  // Every node's certificate at a glance, plus the ACME accounts and DNS
  // providers used to get them.
  import { ListTile, Page } from '../../tiles';
  import { denied, need, rootOnly } from '../../../lib/rights.svelte';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { isOff, nodes, cluster, refresh } from '../../../lib/cluster.svelte';
  import { certState, shortName, stateDot, stateText, type State } from '../../../lib/certs';
  import { addAccount, addProvider, contactOf, delAccount, delProvider, editAccount, editProvider } from '../../../lib/certforms';

  type R = { node: string; online: boolean; st: State | null };
  let rows = $state<R[] | null>(null);
  let accounts = $state<{ name: string; contact: string; service: string }[] | null>(null);
  let plugins = $state<any[] | null>(null);

  async function load() {
    if (!cluster.loaded) await refresh(); // which nodes there are isn't known yet when the page is opened directly
    const [a, p, dirs] = await Promise.all([kept<any[]>('/cluster/acme/account'), kept<any[]>('/cluster/acme/plugins'), kept<any[]>('/cluster/acme/directories')]);
    accounts = a && await Promise.all(a.map(async (x) => {
      const i = await kept<any>(`/cluster/acme/account/${encodeURIComponent(x.name)}`);
      return { name: x.name, contact: contactOf(i), service: dirs?.find((d) => d.url === i?.directory)?.name ?? i?.directory ?? '' };
    }));
    plugins = p && p.filter((x) => x.type === 'dns');
    rows = await Promise.all(nodes().map(async (n) => {
      if (isOff(n)) return { node: n.node!, online: false, st: null };
      const [c, cfg] = await Promise.all([kept<any[]>(`/nodes/${n.node}/certificates/info`), kept<any>(`/nodes/${n.node}/config`)]);
      return { node: n.node!, online: true, st: certState(c, cfg) };
    }));
  }
  $effect(() => live(load));
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', '/'));
</script>

<Page title="Certificates" sub="Each node's web certificate, and the accounts used to get trusted ones.">
  <ListTile title="Node certificates" {rows} key={(r) => r.node} onRow={'node/{node}/certs'} cols={[
    { label: 'Node', get: (r) => ({ obj: { node: r.node } }) },
    { label: 'Covers', get: (r) => (r.st?.main.san ?? []).join(', '), search: true },
    { label: 'Issued by', get: (r) => r.st && shortName(r.st.main.issuer) },
    { label: 'State', get: (r) => (r.online ? { dot: stateDot(r.st), text: stateText(r.st) } : { text: 'node is offline', tone: 'mute' }), card: 'body' },
  ]} foot={[!!rows?.some((r) => r.st && !r.st.custom) && "Self-signed certificates work, but browsers warn about them. For a trusted one: add an account here, then a domain on the node's own page."]} />
  <ListTile title="Accounts" delMany={false} rows={rows && (accounts ?? [])} key={(a) => a.name} pick={false} what="the accounts" path="/cluster/acme/account" error={rows && !accounts ? "Couldn't read the accounts." : ''}
    buttons={[{ label: '+ Account', run: () => addAccount(accounts?.map((a) => a.name)), no: rootOnly() }]} cols={[
      { label: 'Name', get: (a) => ({ text: a.name, strong: true }) },
      { label: 'Email', get: (a) => (denied(`/cluster/acme/account/${encodeURIComponent(a.name)}`) ? 'only root@pam may see this' : a.contact) },
      { label: 'Service', get: (a) => a.service },
    ]} acts={(a) => ({ no: rootOnly(), label: a.name, edit: () => editAccount(a.name, a.contact), del: () => delAccount(a.name) })}
    empty={{ title: 'No accounts', text: "An account with Let's Encrypt is free and gets certificates that browsers trust." }} />
  <ListTile title="DNS providers" rows={rows && (plugins ?? [])} key={(p) => p.plugin} pick={false} what="the DNS providers" path="/cluster/acme/plugins" error={rows && !plugins ? "Couldn't read the DNS providers." : ''}
    buttons={[{ label: '+ DNS provider', run: () => addProvider((plugins ?? []).map((p) => p.plugin)), no }]} cols={[
      { label: 'Name', get: (p) => ({ text: p.plugin, strong: true }) },
      { label: 'Provider', get: (p) => p.api },
    ]} acts={(p) => ({ no, label: p.plugin, edit: () => editProvider(p.plugin), del: () => delProvider(p.plugin) })}
    empty={{ title: 'No DNS providers', text: 'With one, a node can prove a domain is yours without opening port 80 to the internet.' }} />
</Page>
