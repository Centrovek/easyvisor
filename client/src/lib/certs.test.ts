import { describe, it, expect, vi, afterEach } from 'vitest';
import * as X from './certs.fixtures';
import { acmeParams, base64, certState, covers, domainCheck, nodeAcme, pemBlocks, readCert, readData, readUpload, shortName, stateDot, writeData } from './certs';
import { addAccount, orderCert, uploadDialog, uploadCert } from './certforms';
import { form, runSubmit } from './form.svelte';
import { dialog, closeDialog } from './confirm.svelte';
import { setTransport, waitTask } from './api';

const YEAR = Date.UTC(2027, 0, 1) / 1000;

describe('reading a certificate', () => {
  it('finds names, addresses, dates and who signed it', () => {
    const c = readCert(pemBlocks(X.RSA)[0].der);
    expect(c).toMatchObject({ cn: 'pve1.example.com', issuer: 'Test CA', ca: false, names: ['pve1.example.com', '*.lab.example.com', '192.0.2.10', '2001:db8:0:0:0:0:0:1'] });
    expect(new Date(c.until * 1000).toISOString()).toBe('2029-09-18T03:59:54.000Z');
    expect(readCert(pemBlocks(X.CA)[0].der).ca).toBe(true);
  });
});

describe('checking an upload', () => {
  it('accepts a key that belongs to the certificate, in each format', () => {
    for (const [c, k] of [[X.RSA, X.RSA_KEY], [X.RSA, X.RSA_KEY_OLD], [X.EC, X.EC_KEY], [X.EC, X.EC_KEY_OLD]]) expect(readUpload(c, k).key).toContain('PRIVATE KEY');
    expect(readUpload(`${X.RSA}\n${X.CA}`, X.RSA_KEY).warn).toEqual([]);
  });
  it('sends only the certificates and the key, also from one file', () => {
    const u = readUpload(`notes\r\n${X.EC}\n${X.EC_KEY_OLD}`.replace(/\n/g, '\r\n'), '');
    expect(u.certificates).toBe(X.EC + '\n');
    expect(u.key).toMatch(/^-----BEGIN EC PRIVATE KEY-----\n/);
    expect(u.key).not.toContain('\r');
  });
  it('refuses a key for another certificate, a wrong order, and keys with a password', () => {
    expect(() => readUpload(X.RSA, X.EC_KEY)).toThrow(/doesn't belong/);
    expect(() => readUpload(X.EC, X.RSA_KEY)).toThrow(/doesn't belong/);
    expect(() => readUpload(`${X.CA}\n${X.RSA}`, X.RSA_KEY)).toThrow(/come first/);
    for (const k of [X.KEY_WITH_PASSWORD, X.OLD_KEY_WITH_PASSWORD]) expect(() => readUpload(X.RSA, k)).toThrow(/password/);
  });
  it('says what is missing or damaged', () => {
    expect(() => readUpload('hello', X.EC_KEY)).toThrow(/No certificate/);
    expect(() => readUpload(X.EC, '')).toThrow(/No private key/);
    expect(() => readUpload(X.EC, X.EC, true)).toThrow(/No private key/);
    const l = X.EC.split('\n');
    expect(() => readUpload([l[0], l[1], l[l.length - 1]].join('\n'), X.EC_KEY)).toThrow(/can't be read/);
  });
  it("warns when it can't tell if the key fits, or the chain is missing", () => {
    expect(readUpload(X.ED, X.ED_KEY).warn[0]).toMatch(/Couldn't check/);
    expect(readUpload(X.EC, '', true).warn[0]).toMatch(/already on the node/);
    expect(readUpload(X.RSA, X.RSA_KEY).warn[0]).toMatch(/chain/);
  });
});

describe('how hard to ask about an upload', () => {
  const u = readUpload(`${X.RSA}\n${X.CA}`, X.RSA_KEY);
  it('asks once when nothing is off', () => {
    expect(uploadDialog('pve1', u, null, YEAR).level).toBe('quick');
    expect(uploadDialog('pve1', u, '192.0.2.10', YEAR).level).toBe('quick');
    expect(uploadDialog('pve1', u, '127.0.0.1', YEAR).level).toBe('quick');
  });
  it("wants the node's name when it doesn't cover this address, or isn't valid now", () => {
    expect(uploadDialog('pve1', u, 'pve2.example.com', YEAR)).toMatchObject({ level: 'typed', name: 'pve1' });
    expect(uploadDialog('pve1', u, null, Date.UTC(2031, 0) / 1000).level).toBe('typed');
    expect(uploadDialog('pve1', u, null, Date.UTC(2025, 0) / 1000).level).toBe('typed');
  });
});

describe('names', () => {
  it('matches hosts, wildcards and addresses', () => {
    const n = readCert(pemBlocks(X.RSA)[0].der).names;
    for (const h of ['PVE1.example.com', 'a.lab.example.com', '192.0.2.10', '[2001:db8::1]']) expect(covers(n, h)).toBe(true);
    for (const h of ['pve2.example.com', 'lab.example.com', 'a.b.lab.example.com', '192.0.2.11', '[2001:db8::2]']) expect(covers(n, h)).toBe(false);
  });
  it('shortens both ways of writing a subject', () => {
    expect(shortName('/OU=PVE Cluster Node/O=Proxmox Virtual Environment/CN=pve1.example.com')).toBe('pve1.example.com');
    expect(shortName("C = US, O = Let's Encrypt, CN = R11")).toBe('R11');
    expect(shortName("/C=US/O=Let's Encrypt")).toBe("/C=US/O=Let's Encrypt");
  });
  it('checks domains', () => {
    expect(domainCheck('pve1.example.com', 'standalone')).toBeUndefined();
    expect(domainCheck('*.example.com', 'cf')).toBeUndefined();
    expect(domainCheck('*.example.com', 'standalone')).toMatch(/DNS/);
    for (const d of ['pve1', '192.0.2.1', 'a..b', '-a.example.com', 'a.example.com,plugin=x', 'a.com;b.com']) expect(domainCheck(d, 'cf')).toBeTruthy();
  });
});

describe("a node's domains", () => {
  const cfg = { acme: 'account=le,domains=a.test;b.test', acmedomain0: 'c.test,plugin=cf', acmedomain2: 'domain=d.test,alias=x.test,plugin=cf', digest: 'D' };
  const [a, , c, d] = nodeAcme(cfg).domains;
  it('reads both places', () => {
    expect(nodeAcme(cfg)).toMatchObject({ account: 'le', domains: [{ domain: 'a.test', slot: 'acme' }, { domain: 'b.test' }, { domain: 'c.test', plugin: 'cf', slot: 'acmedomain0' }, { domain: 'd.test', alias: 'x.test' }] });
    expect(nodeAcme(null)).toEqual({ account: '', domains: [] });
  });
  it('adds one without touching the others', () => {
    expect(acmeParams(cfg, null, { domain: 'e.test', plugin: 'cf', alias: '' })).toEqual({ acmedomain1: 'domain=e.test,plugin=cf', digest: 'D' });
    expect(acmeParams(cfg, null, { domain: 'e.test', plugin: 'standalone', alias: '' })).toEqual({ acme: 'account=le,domains=a.test;b.test;e.test', digest: 'D' });
    expect(acmeParams({}, null, { domain: 'e.test', plugin: 'cf', alias: '' }, 'le')).toEqual({ acmedomain0: 'domain=e.test,plugin=cf', acme: 'account=le' });
  });
  it('moves one when how it is proven changes', () => {
    expect(acmeParams(cfg, a, { domain: 'a.test', plugin: 'cf', alias: '' })).toEqual({ acmedomain1: 'domain=a.test,plugin=cf', acme: 'account=le,domains=b.test', digest: 'D' });
    expect(acmeParams(cfg, c, { domain: 'c.test', plugin: 'standalone', alias: '' })).toEqual({ acme: 'account=le,domains=a.test;b.test;c.test', delete: 'acmedomain0', digest: 'D' });
    expect(acmeParams(cfg, d, { domain: 'd2.test', plugin: 'cf', alias: '' })).toEqual({ acmedomain2: 'domain=d2.test,plugin=cf', digest: 'D' });
  });
  it('removes one, and the setting itself once it is empty', () => {
    expect(acmeParams(cfg, d, null)).toEqual({ delete: 'acmedomain2', digest: 'D' });
    const only = { acme: 'domains=a.test' };
    expect(acmeParams(only, nodeAcme(only).domains[0], null)).toEqual({ delete: 'acme' });
  });
  it('refuses a domain twice, and a seventh one', () => {
    expect(() => acmeParams(cfg, null, { domain: 'C.test', plugin: 'cf', alias: '' })).toThrow(/already/);
    const full = Object.fromEntries([0, 1, 2, 3, 4, 5].map((i) => [`acmedomain${i}`, `x${i}.test,plugin=cf`]));
    expect(() => acmeParams(full, null, { domain: 'y.test', plugin: 'cf', alias: '' })).toThrow(/6/);
  });
});

describe('how a certificate stands', () => {
  const soon = Date.now() / 1000 + 20.5 * 86400, own = { filename: 'pveproxy-ssl.pem', notafter: soon, san: ['a.test'] }, self = { filename: 'pve-ssl.pem', notafter: soon + 9e7, san: [] };
  it('uses the uploaded or ordered one, and knows what renews', () => {
    expect(certState([self, own], { acme: 'domains=a.test' })).toMatchObject({ custom: true, days: 20, renews: true });
    expect(certState([self, own], { acme: 'domains=a.test;b.test' })?.renews).toBe(false);
    expect(certState([self], { acme: 'domains=a.test' })).toMatchObject({ custom: false, renews: false });
    expect(certState([], {})).toBeNull();
    expect(stateDot(certState([self], {}))).toBe('w');
  });
});

describe('DNS provider settings', () => {
  it('keeps values with = and drops empty ones', () => {
    expect(readData('A=b=c\n\n D=e\r\n')).toEqual([['A', 'b=c'], ['D', 'e']]);
    expect(writeData([['A', 'b=c'], ['D', '']])).toBe('A=b=c');
    expect(base64('K=é')).toBe('Sz3DqQ==');
  });
});

describe('talking to the node', () => {
  const calls: string[] = [];
  const serve = (f: (m: string, p: string, body: URLSearchParams) => any) => {
    calls.length = 0;
    vi.stubGlobal('document', { cookie: 'PVEAuthCookie=PVE:root@pam:x' });
    vi.stubGlobal('location', { protocol: 'https:', hostname: 'pve1.example.com' });
    setTransport(async (m, p, i) => {
      if (p === '/access/ticket') return { status: 200, json: { data: { ticket: 't', CSRFPreventionToken: 'c' } } };
      const body = new URLSearchParams(i.body);
      if (m !== 'GET') calls.push(`${m} ${p} ${[...body.keys()].join(',')}`);
      return { status: 200, json: { data: f(m, p, body) ?? null } };
    });
  };
  /** Answer the next question that opens. */
  const answer = async (yes: boolean) => { await vi.waitFor(() => { if (!dialog.current) throw new Error('no question'); }); const d = dialog.current!; closeDialog(yes); return d; };
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); form.spec = null; });

  it('uploads nothing when the answer is no', async () => {
    serve(() => []);
    uploadCert('pve1', false);
    const r = runSubmit(form.spec!, { cert: `${X.RSA}\n${X.CA}`, key: X.RSA_KEY });
    await answer(false);
    expect((await r).err).toMatch(/Nothing was changed/);
    expect(calls).toEqual([]);
  });
  it('replaces and restarts when it is yes', async () => {
    serve(() => []);
    uploadCert('pve2', true);
    const r = runSubmit(form.spec!, { cert: `${X.RSA}\n${X.CA}`, key: X.RSA_KEY });
    await answer(true);
    expect((await r).err).toBeUndefined();
    expect(calls).toEqual(['POST /nodes/pve2/certificates/custom certificates,key,force,restart']);
  });
  it('asks to accept terms before making an account, and wants a key if the service does', async () => {
    let meta: any = { termsOfService: 'https://ca.test/tos' };
    serve((_, p) => (p.startsWith('/cluster/acme/meta') ? meta : null));
    addAccount();
    const v = { name: 'default', contact: 'a@b.test', directory: 'https://ca.test/dir' };
    const r = runSubmit(form.spec!, v);
    expect((await answer(false)).link?.href).toBe('https://ca.test/tos');
    expect((await r).err).toMatch(/Nothing/);
    meta = { externalAccountRequired: true };
    expect((await runSubmit(form.spec!, v)).err).toMatch(/key ID/);
    expect(calls).toEqual([]);
  });
  it('warns about a test service, and about names that miss this address', async () => {
    serve((_, p) => (p === '/nodes/pve1/config' ? { acmedomain0: 'other.test,plugin=cf' } : p === '/cluster/status' ? [{ type: 'node', name: 'pve1', local: 1 }]
      : p.startsWith('/cluster/acme/account/') ? { directory: 'https://acme-staging-v02.api.letsencrypt.org/directory' } : []));
    await orderCert('pve1');
    expect(form.spec!.warn).toMatch(/test service.*pve1\.example\.com/);
  });
  it('stops waiting when the connection is gone, but not when the server answers with an error', async () => {
    vi.useFakeTimers();
    let up = true;
    setTransport(async () => { if (!up) throw new TypeError('Failed to fetch'); return { status: 595, json: {} }; });
    const a = waitTask('pve1', 'UPID:x', 30, 1, 5);
    await vi.advanceTimersByTimeAsync(31000);
    expect(await a).toBe('timeout');
    up = false;
    const b = waitTask('pve1', 'UPID:x', 30, 1, 5);
    await vi.advanceTimersByTimeAsync(6000);
    expect(await b).toBe('lost');
  });
});
