import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentTicket, setTransport } from './api';
import { finishOpenId, returnAddress, returned, startOpenId, takeReturn } from './openid';

const page = { origin: 'https://pve1:8010', protocol: 'https:', pathname: '/easyvisor/app/', search: '', hash: '', assign: vi.fn() };
const replaceState = vi.fn();
let store: Record<string, string>;
let extension = false;
let sent: [string, URLSearchParams][];
let reply: (path: string) => { status: number; json: any };

const AUTH = 'https://id.example/authorize?client_id=pve&state=S1&nonce=N';
const go = (search: string) => { page.search = search; };

beforeEach(() => {
  store = {}; sent = []; extension = false;
  Object.assign(page, { origin: 'https://pve1:8010', pathname: '/easyvisor/app/', search: '', hash: '' });
  page.assign.mockClear(); replaceState.mockClear();
  vi.stubGlobal('document', { cookie: '', getElementById: () => (extension ? {} : null) });
  vi.stubGlobal('location', page);
  vi.stubGlobal('history', { replaceState });
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } });
  reply = (path) => ({ status: 200, json: { data: path.endsWith('auth-url') ? AUTH : { ticket: 'PVE:ann@home.lan@corp:AA', CSRFPreventionToken: 'c', username: 'ann@home.lan@corp' } } });
  setTransport(async (_m, path, init) => { sent.push([path, new URLSearchParams(init.body)]); return reply(path); });
});
afterEach(async () => { await finishOpenId(); vi.unstubAllGlobals(); });

describe('signing in through OpenID', () => {
  it('goes to the provider and finishes with the same return address', async () => {
    expect(await startOpenId('corp', 'node/pve1')).toBeNull();
    expect(page.assign).toHaveBeenCalledWith(AUTH);
    go('?code=C1&state=S1&session_state=x');
    takeReturn(false);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/easyvisor/app/#/node/pve1');
    expect(returned()?.realm).toBe('corp');
    expect(await finishOpenId()).toEqual({ ok: true });
    expect(currentTicket()?.split(';')[0]).toBe('PVE:ann@home.lan@corp:AA');
    expect(sent.map(([p, b]) => [p, Object.fromEntries(b)])).toEqual([
      ['/access/openid/auth-url', { realm: 'corp', 'redirect-url': 'https://pve1:8010/easyvisor/app/' }],
      ['/access/openid/login', { code: 'C1', state: 'S1', 'redirect-url': 'https://pve1:8010/easyvisor/app/' }],
    ]);
    expect(returned()).toBeNull();
  });

  it('refuses an answer to a sign-in from elsewhere, and does not send its code', async () => {
    go('?code=EVIL&state=S9');
    takeReturn(false);
    expect(replaceState).toHaveBeenCalled();
    expect(await finishOpenId()).toMatchObject({ ok: false });
    expect(sent).toEqual([]);
  });

  it("leaves the standard page's own sign-in alone in the extension", async () => {
    extension = true;
    Object.assign(page, { origin: 'https://pve1:8006', pathname: '/' });
    go('?code=C&state=S9');
    takeReturn(true);
    expect(replaceState).not.toHaveBeenCalled();
    expect(returned()).toBeNull();
    await startOpenId('corp', 'dash');
    expect(sent[0][1].get('redirect-url')).toBe('https://pve1:8006');
    go('?code=C&state=S1');
    takeReturn(true);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/#easyvisor');
  });

  it('says when the provider refused', async () => {
    await startOpenId('corp', 'dash');
    go('?error=access_denied&state=S1');
    takeReturn(false);
    expect(await finishOpenId()).toEqual({ ok: false, error: expect.stringContaining('cancelled or refused') });
    expect(sent).toHaveLength(1);
  });

  it("stays here when Proxmox can't start it or gives a bad address", async () => {
    reply = () => ({ status: 500, json: { data: null, message: 'discovery failed\n' } });
    expect(await startOpenId('corp', 'dash')).toContain('discovery failed');
    reply = () => ({ status: 200, json: { data: 'javascript:alert(1)?state=S' } });
    expect(await startOpenId('corp', 'dash')).toContain("can't be used");
    expect(page.assign).not.toHaveBeenCalled();
  });

  it('leaves other addresses alone, and drops index.html from the return address', () => {
    go('?code=C');
    takeReturn(false);
    expect(replaceState).not.toHaveBeenCalled();
    page.pathname = '/easyvisor/app/index.html';
    expect(returnAddress()).toBe('https://pve1:8010/easyvisor/app/');
  });
});
