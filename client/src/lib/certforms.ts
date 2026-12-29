// Certificate actions: upload, order, renew, revoke and remove a node's
// certificate, its domains, and the cluster's ACME accounts and DNS providers.
import { capital } from './format';
import { ApiError, get, opt, write, waitTask } from './api';
import { ask, type DialogSpec, type Fact } from './confirm.svelte';
import { nodes } from './cluster.svelte';
import { openForm, clean, ident, type Field, type FormSpec, type Opt, type Vals } from './form.svelte';
import { act, num } from './editors';
import { acmeParams, base64, certState, covers, dayText, daysLeft, domainCheck, nodeAcme, readData, readUpload, writeData, type Domain, type Upload } from './certs';

const enc = encodeURIComponent;
const list = (x: string[]) => (x.length > 6 ? `${x.slice(0, 6).join(', ')} and ${x.length - 6} more` : x.join(', '));
const nothing = () => new Error('Nothing was changed.');

/** This computer's own address: a tunnel or the development proxy, which no certificate covers. */
const tunnel = (host: string) => /^(localhost$|127\.|\[?::1)/.test(host);

/** Whether this page comes from that node, so changing its certificate touches this very connection. */
async function isHere(node: string): Promise<boolean> {
  const l = (await opt<any[]>('/cluster/status')) ?? [];
  return l.some((x) => x.type === 'node' && x.local && x.name === node);
}
const LOST = 'Lost contact with the node. It has probably switched certificates, and your browser wants you to accept the new one. Reload this page, then check here and in Tasks.';
/** After this page's own node changed certificates. */
async function offerReload(node: string, lost = false) {
  if (await ask({ level: 'quick', title: 'Reload this page?', ok: 'Reload', body: `${lost ? `The connection dropped while ${node} switched certificates. Reload to see whether it worked.` : `${node} now uses another certificate. Reload so your browser picks it up.`} It may ask you to accept the certificate or sign in again. Consoles open on this page close.` })) location.reload();
}
/** Run a call that restarts the node's web page. A dropped connection to this very node isn't a failure. */
async function switching(node: string, here: boolean, call: () => Promise<unknown>) {
  let lost = false;
  try { await call(); } catch (e) {
    if (e instanceof ApiError || !here) throw e;
    lost = true;
  }
  if (here) setTimeout(() => offerReload(node, lost), 100);
}

// ---- upload and remove --------------------------------------------------------------

/** How to ask before using an uploaded certificate. `host` is the address in the browser when it's this node's page. */
export function uploadDialog(node: string, u: Upload, host: string | null, now = Date.now() / 1000): DialogSpec {
  const names = u.cert.names.length ? u.cert.names : [u.cert.cn], facts: Fact[] = [], left = daysLeft(u.cert.until, now);
  facts.push({ t: `Covers ${list(names)}` });
  const dead = left < 0 || u.cert.from > now;
  facts.push(u.cert.from > now ? { k: 'b', t: "Isn't valid yet" } : { k: left < 0 ? 'b' : left < 30 ? 'w' : undefined, t: left < 0 ? 'Has already expired' : capital(dayText(left)) });
  const off = host !== null && !tunnel(host) && !covers(names, host);
  if (off) facts.push({ k: 'w', t: `Doesn't cover ${host}, the address you are using now, so your browser will warn about it` });
  for (const t of u.warn) facts.push({ k: 'w', t });
  return { level: dead || off || u.warn.length ? 'typed' : 'quick', title: `Use this certificate on ${node}?`, name: node, ok: 'Use it', facts,
    body: "The node's web page restarts with it. Guests keep running." };
}

const PEM = '.pem,.crt,.cer,.key,.txt';
export const uploadCert = (node: string, hasKey: boolean) => openForm({
  title: `Upload a certificate · ${node}`, ok: 'Check and upload',
  intro: "For a certificate you got elsewhere. It is checked here first, then the node's web page starts using it.",
  fields: [
    { k: 'cert', label: 'Certificate, then the ones that signed it', type: 'textarea', req: true, accept: PEM, placeholder: '-----BEGIN CERTIFICATE-----' },
    { k: 'key', label: 'Private key', type: 'textarea', accept: PEM, placeholder: '-----BEGIN PRIVATE KEY-----', help: hasKey ? 'Without a password. Leave empty to keep the key on the node.' : 'Without a password. Leave empty if the file above has it too.' },
  ],
  submit: async (v) => {
    const u = readUpload(v.cert, v.key, hasKey), here = await isHere(node);
    if (!(await ask(uploadDialog(node, u, here ? location.hostname : null)))) throw nothing();
    await switching(node, here, () => write('POST', `/nodes/${node}/certificates/custom`, clean({ certificates: u.certificates, key: u.key, force: 1, restart: 1 })));
  },
});

export async function removeCert(node: string) {
  const here = await isHere(node);
  if (!(await ask({ level: 'quick', title: `Remove ${node}'s certificate?`, danger: true, ok: 'Remove', body: "The node goes back to the one the cluster signed itself. Browsers warn about that one until it is accepted. The certificate and its private key are deleted from the node.",
    facts: here ? [{ k: 'w', t: 'You are using this node now: reload the page afterwards' }] : [] }))) return;
  await act('Remove the certificate', () => switching(node, here, () => write('DELETE', `/nodes/${node}/certificates/custom?restart=1`)), false);
}

// ---- order, renew, revoke --------------------------------------------------------------

type Acct = { directory: string; staging: boolean } | null;
async function account(name: string): Promise<Acct> {
  const a = await opt<any>(`/cluster/acme/account/${enc(name)}`);
  return a ? { directory: a.directory ?? '', staging: /staging/i.test(a.directory ?? '') } : null;
}
const task = (node: string, here: boolean): Pick<FormSpec, 'long' | 'wait' | 'done'> => ({
  long: true,
  // the last step restarts the web page, which can cut this page off for good if the browser doesn't trust the new certificate
  wait: async (n, upid) => { const st = await waitTask(n, upid, 3600, 1, here ? 20 : 0); return st === 'lost' ? LOST : st; },
  done: () => { if (here) setTimeout(() => offerReload(node), 100); },
});

/** Order a certificate for the node's domains, or renew the one it has. */
export async function orderCert(node: string, renew = false) {
  const [cfg, certs, here] = await Promise.all([opt<any>(`/nodes/${node}/config`), opt<any[]>(`/nodes/${node}/certificates/info`), isHere(node)]);
  const { domains, account: name } = nodeAcme(cfg), s = certState(certs, cfg), acct = await account(name || 'default');
  const warn = [
    acct?.staging && "This account uses a test service. Browsers won't trust its certificates.",
    s?.custom && !s.renews && 'This replaces the certificate the node uses now.',
    here && !tunnel(location.hostname) && !domains.some((d) => covers([d.domain], location.hostname)) && `None of the domains is ${location.hostname}, the address you are using now, so your browser will warn about it.`,
    renew && s && s.days > 30 && `The one it has is good for another ${s.days} days. Ordering often can run into the service's limits.`,
  ].filter(Boolean).join(' ');
  openForm({
    title: renew ? `Renew ${node}'s certificate?` : `Order a certificate for ${node}?`, ok: renew ? 'Renew' : 'Order it',
    intro: `For ${list(domains.map((d) => d.domain))}. This takes a minute or more. The node's web page restarts at the end; guests keep running.${domains.some((d) => d.plugin === 'standalone') ? ' Port 80 on this node must be reachable from the internet for domains proven that way.' : ''}`,
    warn: warn || undefined, fields: [], ...task(node, here),
    submit: async () => ({ node, upid: await write<string>(renew ? 'PUT' : 'POST', `/nodes/${node}/certificates/acme/certificate`, { force: 1 }) }),
  });
}

export async function revokeCert(node: string) {
  const here = await isHere(node);
  openForm({
    title: `Revoke ${node}'s certificate?`, ok: 'Revoke', danger: () => true,
    intro: "Tells the service that issued it that it must not be trusted any more, for example because its key leaked. This can't be undone. The node goes back to the certificate the cluster signed itself.",
    fields: [{ k: 'name', label: `Type ${node} to confirm`, req: true, wide: true, check: (x) => (x.trim() === node ? undefined : "That isn't the node's name.") }],
    ...task(node, here),
    submit: async () => ({ node, upid: await write<string>('DELETE', `/nodes/${node}/certificates/acme/certificate`) }),
  });
}

// ---- a node's domains and account ----------------------------------------------------------

const accountNames = async () => ((await opt<any[]>('/cluster/acme/account')) ?? []).map((a) => a.name as string);
const saveNode = async (node: string, p: Record<string, string>) => { if (Object.keys(p).some((k) => k !== 'digest')) await write('PUT', `/nodes/${node}/config`, p); };

async function domainForm(node: string, old: Domain | null) {
  const [plugins, accounts] = await Promise.all([opt<any[]>('/cluster/acme/plugins'), accountNames()]);
  const how: Opt[] = [...(plugins ?? []).filter((p) => p.type === 'dns').map((p) => [p.plugin, `DNS · ${p.plugin}${p.api ? ` (${p.api})` : ''}`] as Opt), ['standalone', 'Port 80, reachable from the internet']];
  if (old && !how.some(([x]) => x === old.plugin)) how.push([old.plugin, `${old.plugin} (not found)`]);
  openForm({
    title: old ? `Edit ${old.domain}` : `Add a domain · ${node}`, ok: old ? 'Save' : 'Add',
    intro: how.length > 1 ? undefined : 'Most home networks prove a domain through DNS, which needs no open ports. Add a DNS provider on the Datacenter Certificates page to choose it here.',
    fields: [
      { k: 'domain', label: 'Domain', req: true, def: old?.domain ?? '', placeholder: `${node}.example.com`, check: (x, v) => domainCheck(x.trim(), v.plugin) },
      { k: 'plugin', label: 'Proven by', type: 'select', def: old?.plugin ?? how[0][0], options: how },
      { k: 'alias', label: 'Check another domain instead', def: old?.alias ?? '', show: (v) => v.plugin !== 'standalone', more: true, wide: true, placeholder: 'none', help: 'For a DNS provider without an API: point _acme-challenge of this domain (a CNAME record) to _acme-challenge of a domain that has one, and enter that domain.' },
    ],
    submit: async (v) => {
      const cfg = await get<any>(`/nodes/${node}/config`), now = nodeAcme(cfg);
      if (old && !now.domains.some((d) => d.slot === old.slot && d.domain === old.domain)) throw new Error('Someone else changed this domain meanwhile. Close this and look again.');
      // a node without a working account gets the first one there is
      const acct = accounts.length && !accounts.includes(now.account || 'default') ? accounts[0] : undefined;
      await saveNode(node, acmeParams(cfg, old, { domain: v.domain.trim(), plugin: v.plugin, alias: (v.alias ?? '').trim() }, acct));
    },
  });
}
export const addDomain = (node: string) => domainForm(node, null);
export const editDomain = (node: string, d: Domain) => domainForm(node, d);
export async function removeDomain(node: string, d: Domain) {
  if (!(await ask({ level: 'quick', title: `Remove ${d.domain}?`, ok: 'Remove', danger: true, body: "The certificate the node has now stays as it is. The next one won't cover this domain, and without any domains Proxmox stops renewing it." }))) return;
  await act(`Remove ${d.domain}`, async () => {
    const cfg = await get<any>(`/nodes/${node}/config`);
    if (!nodeAcme(cfg).domains.some((x) => x.slot === d.slot && x.domain === d.domain)) throw new Error('someone else changed it meanwhile.');
    await saveNode(node, acmeParams(cfg, d, null));
  }, false);
}
export const chooseAccount = (node: string, cur: string) => openForm({
  title: `Account for ${node}`, ok: 'Save', intro: 'The account this node orders its certificates with.',
  fields: [{ k: 'account', label: 'Account', type: 'select', def: cur || 'default', options: async () => (await accountNames()).map((a) => [a, a] as Opt), req: true }],
  submit: async (v) => { const cfg = await get<any>(`/nodes/${node}/config`); await saveNode(node, acmeParams(cfg, null, null, v.account)); },
});

// ---- accounts ------------------------------------------------------------------------------

/** Nodes whose settings match, and nodes that couldn't be asked. */
async function nodesWith(f: (a: ReturnType<typeof nodeAcme>) => boolean) {
  const all = await Promise.all(nodes().map(async (n) => ({ n: n.node!, cfg: await opt<any>(`/nodes/${n.node}/config`) })));
  return { used: all.filter((x) => x.cfg && f(nodeAcme(x.cfg))).map((x) => x.n), missed: all.filter((x) => !x.cfg).map((x) => x.n) };
}
const usedText = (u: { used: string[]; missed: string[] }, then: string) =>
  `${u.used.length ? `Used by ${list(u.used)}. ${then}` : u.missed.length ? '' : 'No node uses it.'}${u.missed.length ? ` Couldn't check ${list(u.missed)}.` : ''}`.trim();

const email = (x: string) => (/^[^\s@,]+@[^\s@,]+$/.test(x.trim()) ? undefined : 'An email address.');
const url = (x: string) => (/^https?:\/\/\S+$/.test(x.trim()) ? undefined : 'An address that starts with https://');
export const addAccount = (names: string[] = []) => openForm({
  title: 'Add a certificate account',
  intro: "Certificates from Let's Encrypt are free, and need a domain name you own. Proxmox renews them by itself. Another service that speaks ACME works too.",
  fields: [
    { k: 'name', label: 'Name', def: names.includes('default') ? '' : 'default', req: true, check: (x) => ident(x) ?? (names.includes(x) ? 'There is already one with this name.' : undefined) },
    { k: 'contact', label: 'Email', req: true, check: email },
    { k: 'directory', label: 'Service', type: 'select', wide: true, options: async () => [...((await opt<any[]>('/cluster/acme/directories')) ?? []).map((d) => [d.url, d.name] as Opt), ['custom', 'Another one…']] },
    { k: 'url', label: 'Its directory address', req: true, wide: true, show: (v) => v.directory === 'custom', placeholder: 'https://acme.example.com/directory', check: url },
    { k: 'kid', label: 'Key ID', show: (v) => v.directory === 'custom', help: 'Only if the service gave you one', check: (_, v) => (v.hmac ? undefined : 'Goes together with the HMAC key.') },
    { k: 'hmac', label: 'HMAC key', type: 'password', show: (v) => v.directory === 'custom', check: (_, v) => (v.kid ? undefined : 'Goes together with the key ID.') },
  ],
  submit: async (v) => {
    const directory = v.directory === 'custom' ? v.url.trim() : v.directory;
    const meta = (await get<any>(`/cluster/acme/meta?directory=${enc(directory)}`)) ?? {};
    if (meta.externalAccountRequired && !v.kid) throw new Error('This service needs a key ID and HMAC key. You get them from its website.');
    const tos = String(meta.termsOfService ?? '');
    if (tos && !(await ask({ level: 'quick', title: 'Accept the terms of service?', body: `The service needs you to accept its terms: ${tos}`, link: /^https?:\/\//.test(tos) ? { href: tos, label: 'Read them' } : undefined, ok: 'Accept' }))) throw nothing();
    return { upid: await write<string>('POST', '/cluster/acme/account', clean({ name: v.name, contact: v.contact.trim(), directory, tos_url: tos, 'eab-kid': v.kid, 'eab-hmac-key': v.hmac })) };
  },
});
export const contactOf = (a: any) => [].concat(a?.account?.contact ?? []).map((c: string) => String(c).replace(/^mailto:/, '')).join(', ');
export const editAccount = (name: string, contact: string) => openForm({
  title: `Edit account ${name}`, ok: 'Save',
  fields: [{ k: 'contact', label: 'Email', def: contact, req: true, wide: true, check: email }],
  submit: async (v) => ({ upid: await write<string>('PUT', `/cluster/acme/account/${enc(name)}`, { contact: v.contact.trim() }) }),
});
export async function delAccount(name: string) {
  const u = await nodesWith((a) => a.domains.length > 0 && (a.account || 'default') === name);
  openForm({
    title: `Delete account ${name}?`, ok: 'Delete', danger: () => true,
    intro: `Closes it at the service for good. Certificates it already got stay valid until they expire. ${usedText(u, 'Their certificates stop renewing until you choose another account.')}`,
    fields: u.used.length ? [{ k: 'name', label: `Type ${name} to confirm`, req: true, wide: true, check: (x) => (x.trim() === name ? undefined : "That isn't its name.") }] : [],
    submit: async () => ({ upid: await write<string>('DELETE', `/cluster/acme/account/${enc(name)}`) }),
  });
}

// ---- DNS providers ---------------------------------------------------------------------------

type Provider = { id: string; name: string; fields: [string, { description?: string; default?: string }][] };
async function providers(): Promise<Provider[]> {
  const l = await get<any[]>('/cluster/acme/challenge-schema');
  return l.filter((p) => p.type === 'dns').map((p) => ({ id: p.id, name: p.schema?.name || p.name || p.id, fields: Object.entries<any>(p.schema?.fields ?? {}).sort((a, b) => a[0].localeCompare(b[0])) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
const fieldKey = (api: string, name: string) => `x:${api}:${name}`;
const secret = (name: string) => /key|token|secret|pass|pwd/i.test(name) && !/(^|_)(id|kid)$/i.test(name);
/** The settings to send, from the form's values: the provider's own fields, then the other lines. */
export function providerData(v: Vals, p: Provider | undefined): string {
  return writeData([...(p?.fields ?? []).map(([n]) => [n, (v[fieldKey(p!.id, n)] ?? '').trim()] as [string, string]), ...readData(v.other), ...readData(v.raw)]);
}
async function providerForm(old: any | null, names: string[]) {
  const all = await providers(), has = new Map(readData(old?.data)), known = all.find((p) => p.id === old?.api);
  const extra = writeData([...has].filter(([k]) => !known?.fields.some(([n]) => n === k)));
  const find = (v: Vals) => all.find((p) => p.id === v.api);
  const ids = all.map((p) => [p.id, p.name === p.id ? p.id : `${p.name} (${p.id})`] as Opt);
  if (old && !known) ids.unshift([old.api, old.api]);
  openForm({
    title: old ? `Edit DNS provider ${old.plugin}` : 'Add a DNS provider', ok: old ? 'Save' : 'Add',
    intro: 'Proves that a domain is yours by adding a record to it for a moment. Needs no open ports. Proxmox keeps these settings in the cluster, where only root can read the file.',
    fields: [
      ...(old ? [] : [{ k: 'id', label: 'Name', req: true, placeholder: 'e.g. cloudflare', check: (x) => ident(x) ?? (names.includes(x) ? 'There is already one with this name.' : undefined) } as Field]),
      { k: 'api', label: 'Provider', type: 'select', def: old?.api ?? (all.some((p) => p.id === 'cf') ? 'cf' : ''), options: ids },
      ...all.flatMap((p) => p.fields.map(([n, f]): Field => ({ k: fieldKey(p.id, n), label: n, help: f.description, placeholder: f.default, type: secret(n) ? 'password' : 'text', def: p.id === old?.api ? has.get(n) : undefined, show: (v) => v.api === p.id }))),
      { k: 'raw', label: 'Settings', type: 'textarea', def: known?.fields.length ? '' : extra, show: (v) => !find(v)?.fields.length, placeholder: 'NAME=value', help: 'One per line, with the names the acme.sh documentation gives for this provider.' },
      { k: 'other', label: 'Other settings', type: 'textarea', def: known?.fields.length ? extra : '', show: (v) => !!find(v)?.fields.length, more: true, placeholder: 'NAME=value', help: 'One per line' },
      { k: 'delay', label: 'Wait before checking', unit: 'seconds', def: String(old?.['validation-delay'] ?? 30), check: num(0, 172800), help: 'So the new record has time to spread', more: true },
    ],
    submit: async (v) => {
      const data = providerData(v, find(v));
      if (!data) throw new Error("Fill in the provider's settings.");
      const p = { api: v.api, data: base64(data), 'validation-delay': v.delay || '30' };
      if (old) await write('PUT', `/cluster/acme/plugins/${enc(old.plugin)}`, clean({ ...p, digest: old.digest }));
      else await write('POST', '/cluster/acme/plugins', { id: v.id, type: 'dns', ...p });
    },
  });
}
const failed = (title: string, e: unknown) => ask({ level: 'block', title, body: e instanceof Error ? e.message : String(e) });
export const addProvider = (names: string[]) => providerForm(null, names).catch((e) => failed("Couldn't load the DNS providers", e));
export const editProvider = (name: string) => get<any>(`/cluster/acme/plugins/${enc(name)}`).then((p) => providerForm({ ...p, plugin: name }, [])).catch((e) => failed(`Couldn't load ${name}`, e));
export async function delProvider(name: string) {
  const u = await nodesWith((a) => a.domains.some((d) => d.plugin === name));
  if (!(await ask({ level: u.used.length ? 'typed' : 'quick', title: `Delete DNS provider ${name}?`, name, ok: 'Delete', danger: true, body: usedText(u, 'Their certificates stop renewing until those domains are proven another way.') }))) return;
  await act(`Delete ${name}`, () => write('DELETE', `/cluster/acme/plugins/${enc(name)}`), false);
}
