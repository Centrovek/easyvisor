<script lang="ts">
  // The certificate the node's web interface uses: what it covers and when it
  // runs out, getting one from Let's Encrypt (or another ACME service), or
  // uploading one.
  import { FactsTile, ListTile, Page } from '../../tiles';
  import { need, rootOnly } from '../../../lib/rights.svelte';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { ask } from '../../../lib/confirm.svelte';
  import { certState, daysLeft, dayText, nodeAcme, shortName, stateDot, stateText } from '../../../lib/certs';
  import { addAccount, addDomain, chooseAccount, editDomain, orderCert, removeCert, removeDomain, revokeCert, uploadCert } from '../../../lib/certforms';

  let { node }: { node: string } = $props();
  let certs = $state<any[] | null>(null);
  let cfg = $state<any>(null);
  let accounts = $state<string[] | null>(null);
  let plugins = $state<any[]>([]);
  let loaded = $state(false);

  const st = $derived(certState(certs, cfg));
  const acme = $derived(nodeAcme(cfg));
  const account = $derived(acme.account || 'default');
  const hasAccount = $derived(!!accounts?.includes(account));
  const noCert = $derived(need('Sys.Modify', `/nodes/${node}/certificates`));
  const fp = $derived(String(st?.main.fingerprint ?? ''));
  const day = (t: number) => new Date(t * 1000).toLocaleDateString();
  const how = (p: string) => (p === 'standalone' ? 'Port 80' : `DNS · ${p}${plugins.length && !plugins.some((x) => x.plugin === p) ? ' (not found)' : ''}`);
  const FILES: Record<string, string> = { 'pve-root-ca.pem': "The cluster's own authority", 'pve-ssl.pem': 'Signed by the cluster', 'pveproxy-ssl.pem': 'Uploaded or ordered' };

  async function load() {
    const [c, f, a, p] = await Promise.all([kept<any[]>(`/nodes/${node}/certificates/info`), kept<any>(`/nodes/${node}/config`), kept<any[]>('/cluster/acme/account'), kept<any[]>('/cluster/acme/plugins')]);
    certs = c; cfg = f; accounts = a?.map((x) => x.name) ?? null; plugins = p ?? []; loaded = true;
  }
  $effect(() => live(load));

  const view = (c: any) => ask({ level: 'block', title: c.filename, body: `${shortName(c.subject)}, issued by ${shortName(c.issuer)}. Valid ${day(c.notbefore)} to ${day(c.notafter)}. Fingerprint ${c.fingerprint}`, pre: c.pem });
</script>

<Page title="Certificates" {node} sub="What browsers check when they open this node's web page."
  buttons={[st?.custom && { label: 'Remove…', run: () => removeCert(node), no: noCert }, { label: 'Upload…', run: () => uploadCert(node, !!st?.custom), no: noCert, off: !loaded }]}>
  <FactsTile title="In use now" error={loaded && !st ? "Couldn't read the certificates." : ''} facts={!st ? null : [
    { label: 'Name', dot: stateDot(st), val: shortName(st.main.subject) }, { label: 'State', val: stateText(st) },
    { label: 'Covers', val: (st.main.san ?? []).join(', ') }, { label: 'Issued by', val: shortName(st.main.issuer) },
    { label: 'Fingerprint', val: { mono: `${fp.slice(0, 11)}…${fp.slice(-5)}` }, adv: true }, { label: 'File', val: { mono: `/etc/pve/nodes/${node}/${st.main.filename}` }, adv: true },
  ]} foot={[st && !st.custom && 'Signed by the cluster itself. It works, but browsers warn about it. Get a trusted one below, or upload your own.']} />
  <ListTile title="Let's Encrypt" pick={false} rows={loaded ? acme.domains : null} key={(d) => d.slot + d.domain} what="these settings" path={`/nodes/${node}/config`} error={loaded && (!cfg || !accounts) ? "Couldn't read these settings." : ''}
    sub={loaded && accounts && ['Account:', hasAccount ? [account, accounts.length > 1 && { text: 'Change…', run: () => chooseAccount(node, account), no: need('Sys.Modify', '/') }]
      : accounts.length ? [{ text: acme.account ? `${account} no longer exists` : 'none chosen', tone: 'bad' }, { text: 'Choose…', run: () => chooseAccount(node, account), no: need('Sys.Modify', '/') }]
      : ['none yet', { text: '+ Account', run: () => addAccount(), no: rootOnly() }]]}
    cols={[{ label: 'Domain', get: (d) => ({ text: d.domain, strong: true }) }, { label: 'Proven by', get: (d) => how(d.plugin) + (d.alias ? ` through ${d.alias}` : '') }]}
    acts={(d) => ({ no: need('Sys.Modify', '/'), label: d.domain, edit: () => editDomain(node, d), del: () => removeDomain(node, d) })}
    buttons={[{ label: '+ Domain', run: () => addDomain(node), no: need('Sys.Modify', '/') },
      !!acme.domains.length && !!st?.renews && { label: 'Revoke…', run: () => revokeCert(node), no: noCert, off: !hasAccount }, !!acme.domains.length && !!st?.renews && { label: 'Renew now…', run: () => orderCert(node, true), no: noCert, off: !hasAccount },
      !!acme.domains.length && !st?.renews && { label: 'Order certificate…', run: () => orderCert(node), no: noCert, off: !hasAccount, look: 'main' }]}
    empty={{ title: 'No domains yet', text: 'A trusted certificate is free, but needs a domain name you own.' }}
    foot={[[st?.renews ? 'Proxmox renews it by itself in its last 30 days.' : 'Once ordered, Proxmox renews it by itself in its last 30 days.', 'Accounts and DNS providers are on the', { text: 'Datacenter Certificates page', to: 'certs' }, '.']]} />
  {#if certs?.length}<ListTile title="All certificates on this node" pick={false} rows={certs} key={(c) => c.filename} cols={[
    { label: 'File', get: (c) => ({ mono: c.filename }) },
    { label: 'What it is', get: (c) => [FILES[c.filename], c.filename === st?.main.filename && { chip: 'in use' }] },
    { label: 'Issued by', get: (c) => shortName(c.issuer) },
    { label: 'Until', get: (c) => ({ text: day(c.notafter), title: dayText(daysLeft(c.notafter)) }), sort: (c) => c.notafter },
  ]} onRow={view} />{/if}
</Page>
