// Reading certificates and the certificate settings of a node. Nothing here
// calls the API, so it can all be tested. The PEM reader exists because a
// certificate with the wrong key can stop a node's web page from answering,
// so an upload is checked in the browser before it is sent.

// ---- PEM and DER --------------------------------------------------------------

export type Block = { label: string; der: Uint8Array; pem: string };
/** The PEM blocks in a text, ignoring whatever stands around them. Throws if one is damaged. */
export function pemBlocks(text: string): Block[] {
  return [...text.matchAll(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g)].map(([pem, label, body]) => {
    // an old-style encrypted key has header lines before its data
    const b64 = body.replace(/^[A-Za-z-]+:.*$/gm, '').replace(/\s+/g, '');
    let bin: string;
    try { bin = atob(b64); } catch { throw new Error(`The ${label.toLowerCase()} is damaged or cut off.`); }
    return { label, der: Uint8Array.from(bin, (c) => c.charCodeAt(0)), pem: pem.replace(/\r/g, '').trim() + '\n' };
  });
}

type Node = { tag: number; at: number; start: number; end: number };
function node(b: Uint8Array, at: number, limit = b.length): Node {
  let i = at + 2, len = b[at + 1];
  if (len & 0x80) {
    const n = len & 0x7f;
    if (!n || n > 4) throw new Error('bad length');
    len = 0;
    for (let k = 0; k < n; k++) len = len * 256 + b[i++];
  }
  if (!(i + len <= limit)) throw new Error('cut off');
  return { tag: b[at], at, start: i, end: i + len };
}
function kids(b: Uint8Array, n: Node): Node[] {
  const out: Node[] = [];
  for (let i = n.start; i < n.end;) { const k = node(b, i, n.end); out.push(k); i = k.end; }
  return out;
}
const bytes = (b: Uint8Array, n: Node, skip = 0) => b.subarray(n.start + skip, n.end);
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const text = (b: Uint8Array) => new TextDecoder().decode(b);
/** A whole number as hex, without the zero byte that keeps it positive. */
const int = (b: Uint8Array, n: Node) => hex(bytes(b, n)).replace(/^(00)+(?=..)/, '');

// object identifiers, as hex
const OID = { cn: '550403', san: '551d11', basic: '551d13', rsa: '2a864886f70d010101', ec: '2a8648ce3d0201' };

/** The dates in a certificate: 251231235959Z, or with a four-digit year. */
function when(b: Uint8Array, n: Node): number {
  let s = text(bytes(b, n));
  if (n.tag === 0x17) s = (+s.slice(0, 2) < 50 ? '20' : '19') + s;
  return Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14)) / 1000;
}
function commonName(b: Uint8Array, name: Node): string {
  for (const set of kids(b, name)) for (const pair of kids(b, set)) {
    const [k, v] = kids(b, pair);
    if (hex(bytes(b, k)) === OID.cn) return text(bytes(b, v));
  }
  return '';
}
function address(x: Uint8Array): string {
  if (x.length === 4) return x.join('.');
  return Array.from({ length: 8 }, (_, i) => ((x[i * 2] << 8) | x[i * 2 + 1]).toString(16)).join(':');
}

export type Cert = { cn: string; issuer: string; names: string[]; from: number; until: number; ca: boolean; /** Its public key, to match with a private key. */ pub: string };
export function readCert(b: Uint8Array): Cert {
  const tbs = kids(b, kids(b, node(b, 0))[0]);
  const f = tbs[0].tag === 0xa0 ? tbs.slice(1) : tbs; // the version may be left out
  const [, , issuer, dates, subject, spki] = f;
  const [from, until] = kids(b, dates).map((n) => when(b, n));
  const c: Cert = { cn: commonName(b, subject), issuer: commonName(b, issuer), names: [], from, until, ca: false, pub: '' };
  const [alg, bits] = kids(b, spki);
  const rsa = hex(bytes(b, kids(b, alg)[0])) === OID.rsa;
  c.pub = rsa ? int(b, kids(b, node(b, bits.start + 1))[0]) : hex(bytes(b, bits, 1));
  const ext = f.find((n) => n.tag === 0xa3);
  for (const e of ext ? kids(b, kids(b, ext)[0]) : []) {
    const p = kids(b, e), id = hex(bytes(b, p[0])), v = node(b, p[p.length - 1].start);
    if (id === OID.san) for (const n of kids(b, v)) {
      if (n.tag === 0x82) c.names.push(text(bytes(b, n)));
      else if (n.tag === 0x87) c.names.push(address(bytes(b, n)));
    }
    if (id === OID.basic) c.ca = kids(b, v).some((n) => n.tag === 0x01 && b[n.start] !== 0);
  }
  return c;
}

/** The public half of a private key, to compare with a certificate's, or '' if the key doesn't carry it. */
export function publicOf(label: string, b: Uint8Array): string {
  const rsa = (n: Node) => int(b, kids(b, n)[1]);
  const ec = (n: Node) => {
    const p = kids(b, n).find((k) => k.tag === 0xa1);
    return p ? hex(bytes(b, node(b, p.start), 1)) : '';
  };
  const top = node(b, 0);
  if (label === 'RSA PRIVATE KEY') return rsa(top);
  if (label === 'EC PRIVATE KEY') return ec(top);
  const [, alg, inner] = kids(b, top);
  const id = hex(bytes(b, kids(b, alg)[0]));
  return id === OID.rsa ? rsa(node(b, inner.start)) : id === OID.ec ? ec(node(b, inner.start)) : '';
}

export type Upload = { certificates: string; key: string; cert: Cert; /** Things to say before it is used. */ warn: string[] };
const isKey = (b: Block) => b.label.endsWith('PRIVATE KEY');
/** Check what someone wants to upload. Throws, in plain words, if it can't work. */
export function readUpload(certText: string, keyText: string, hasKey = false): Upload {
  const blocks = pemBlocks(certText), certs = blocks.filter((b) => b.label === 'CERTIFICATE');
  if (!certs.length) throw new Error('No certificate found. It must be a text (PEM) file with a line that says BEGIN CERTIFICATE.');
  // one file can hold both
  const key = pemBlocks(keyText).find(isKey) ?? (keyText.trim() ? undefined : blocks.find(isKey));
  if (!key && (keyText.trim() || !hasKey)) throw new Error('No private key found. It must be a text (PEM) file with a line that says BEGIN PRIVATE KEY.');
  if (key && (key.label.startsWith('ENCRYPTED') || /^Proc-Type:.*ENCRYPTED/m.test(key.pem))) throw new Error("The private key has a password, which the node can't use. Remove it first: openssl pkey -in key.pem -out open.pem");
  let read: Cert[], pub = '';
  try { read = certs.map((c) => readCert(c.der)); } catch { throw new Error("A certificate in it can't be read. It may be damaged or cut off."); }
  if (key) { try { pub = publicOf(key.label, key.der); } catch { throw new Error("The private key can't be read. It may be damaged or cut off."); } }
  const warn: string[] = [], c = read[0];
  if (pub && c.pub !== pub) {
    if (read.some((x) => x.pub === pub)) throw new Error("The node's own certificate must come first in the file, before the ones that signed it.");
    throw new Error("The private key doesn't belong to this certificate.");
  }
  if (!pub) warn.push(key ? "Couldn't check that the key belongs to the certificate. If it doesn't, the node's web page stops answering" : 'Uses the private key already on the node. If the certificate was made for another key, the web page can stop answering');
  if (c.issuer !== c.cn && read.length === 1) warn.push("The certificates in between (the chain) aren't included, so some browsers and apps may not trust it");
  return { certificates: certs.map((b) => b.pem).join(''), key: key?.pem ?? '', cert: c, warn };
}

// ---- names and dates ------------------------------------------------------------

/** An IPv6 address the long way, so two spellings compare equal. */
function plain(h: string): string {
  const x = h.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!x.includes(':')) return x;
  const [a, b] = x.split('::'), l = a ? a.split(':') : [], r = b ? b.split(':') : [];
  const mid = b === undefined ? [] : Array(Math.max(0, 8 - l.length - r.length)).fill('0');
  return [...l, ...mid, ...r].map((p) => p.replace(/^0+(?=.)/, '')).join(':');
}
/** Whether a certificate with these names is good for this address. A * stands for exactly one part. */
export function covers(names: string[], host: string): boolean {
  const h = plain(host);
  return names.some((n) => plain(n) === h || (n.startsWith('*.') && h.includes('.') && h.slice(h.indexOf('.')) === n.slice(1).toLowerCase()));
}
export const daysLeft = (until: number, now = Date.now() / 1000) => Math.floor((until - now) / 86400);
export const dayText = (d: number) => (d < 0 ? 'expired' : d === 0 ? 'expires today' : `expires in ${d} day${d === 1 ? '' : 's'}`);
/** The short name out of "/CN=Proxmox/O=PVE" or "CN = R11, O = Let's Encrypt". */
export function shortName(dn: unknown): string {
  const s = String(dn ?? '');
  return (s.match(/(?:^|[/,\s])CN\s*=\s*([^/,]+)/)?.[1] ?? s).trim();
}

// ---- a node's certificate settings --------------------------------------------------

/** "a=1,b=2,x" to { a: '1', b: '2', _: 'x' }. (The one in guest.svelte.ts needs a browser page, which tests don't have.) */
const kv = (v: unknown): Record<string, string> => Object.fromEntries(String(v ?? '').split(',').filter(Boolean).map((x) => { const i = x.indexOf('='); return i < 0 ? ['_', x] : [x.slice(0, i), x.slice(i + 1)]; }));

export type Domain = { domain: string; plugin: string; alias: string; /** Where the node's config has it. */ slot: string };
export type Acme = { account: string; domains: Domain[] };
/** Domains proven over port 80 are one list in `acme`; the others each have an `acmedomain0` to `5`. */
export function nodeAcme(cfg: any): Acme {
  const a = cfg?.acme ? kv(cfg.acme) : {};
  const domains: Domain[] = (a.domains ?? '').split(';').filter(Boolean).map((domain) => ({ domain, plugin: 'standalone', alias: '', slot: 'acme' }));
  for (const slot of Object.keys(cfg ?? {}).filter((k) => /^acmedomain\d+$/.test(k)).sort()) {
    const d = kv(cfg[slot]);
    domains.push({ domain: d.domain ?? d._ ?? '', plugin: d.plugin ?? 'standalone', alias: d.alias ?? '', slot });
  }
  return { account: a.account ?? '', domains };
}
const SLOTS = 6;
/** What to send to change a node's domain (`old`, or null to add) into `next` (or null to remove), and its account. */
export function acmeParams(cfg: any, old: Domain | null, next: Omit<Domain, 'slot'> | null, account?: string): Record<string, string> {
  const a = nodeAcme(cfg);
  if (next && a.domains.some((d) => d.domain.toLowerCase() === next.domain.toLowerCase() && d.slot + d.domain !== (old ? old.slot + old.domain : ''))) throw new Error(`${next.domain} is already in the list.`);
  let list = a.domains.filter((d) => d.slot === 'acme').map((d) => d.domain);
  const out: Record<string, string> = {}, del: string[] = [];
  const toList = next?.plugin === 'standalone';
  if (old?.slot === 'acme') list = toList ? list.map((d) => (d === old.domain ? next!.domain : d)) : list.filter((d) => d !== old.domain);
  else if (toList) list.push(next!.domain);
  if (old && old.slot !== 'acme' && (!next || toList)) del.push(old.slot);
  if (next && !toList) {
    const slot = old && old.slot !== 'acme' ? old.slot : Array.from({ length: SLOTS }, (_, i) => `acmedomain${i}`).find((s) => !cfg?.[s]);
    if (!slot) throw new Error(`Proxmox allows ${SLOTS} domains proven through DNS on a node.`);
    out[slot] = [`domain=${next.domain}`, next.alias && `alias=${next.alias}`, `plugin=${next.plugin}`].filter(Boolean).join(',');
  }
  const who = account ?? a.account;
  const acme = [who && `account=${who}`, list.length && `domains=${list.join(';')}`].filter(Boolean).join(',');
  if (acme) { if (acme !== cfg?.acme) out.acme = acme; } else if (cfg?.acme) del.push('acme');
  if (del.length) out.delete = del.join(',');
  if (cfg?.digest) out.digest = cfg.digest;
  return out;
}

const LABEL = '[a-z0-9]([a-z0-9-]*[a-z0-9])?';
export function domainCheck(x: string, plugin: string): string | undefined {
  if (!new RegExp(`^(\\*\\.)?(${LABEL}\\.)+${LABEL}$`, 'i').test(x) || /^[\d.]+$/.test(x)) return 'A full domain name, like pve1.example.com.';
  if (x.startsWith('*.') && plugin === 'standalone') return 'A domain with * can only be proven through DNS.';
}

export type State = { main: any; custom: boolean; days: number; /** Proxmox renews it by itself. */ renews: boolean };
/** Which certificate a node's web page uses, and how it stands. */
export function certState(certs: any[] | null, cfg: any): State | null {
  const own = certs?.find((c) => c.filename === 'pveproxy-ssl.pem');
  const main = own ?? certs?.find((c) => c.filename === 'pve-ssl.pem');
  if (!main) return null;
  const { domains } = nodeAcme(cfg);
  return { main, custom: !!own, days: daysLeft(main.notafter), renews: !!own && domains.length > 0 && domains.every((d) => (main.san ?? []).some((n: string) => n.toLowerCase() === d.domain.toLowerCase())) };
}
export const stateDot = (s: State | null) => (!s || s.days < 14 ? 'b' : s.days < 30 || !s.custom ? 'w' : '');
export const stateText = (s: State | null) => (!s ? "couldn't be read" : s.days < 0 ? 'expired' : !s.custom ? `self-signed · ${s.days} days left` : s.renews ? `renews by itself · ${s.days} days left` : dayText(s.days));

// ---- DNS providers -----------------------------------------------------------------

/** "NAME=value" lines to pairs. A value may hold more = signs. */
export const readData = (data: unknown): [string, string][] => String(data ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
  const i = l.indexOf('=');
  return i < 0 ? [l, ''] : [l.slice(0, i), l.slice(i + 1)];
});
export const writeData = (pairs: [string, string][]) => pairs.filter(([, v]) => v !== '').map(([k, v]) => `${k}=${v}`).join('\n');
/** Proxmox takes a provider's settings as base64 (of UTF-8 text). */
export const base64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
