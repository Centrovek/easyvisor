import { afterEach, describe, expect, it, vi } from 'vitest';
import { onSignedOutDo, onWrite, opt, renew, setTransport, signIn, write } from './api';

const cookie = (ticket: string) => {
  vi.stubGlobal('document', { cookie: 'PVEAuthCookie=' + encodeURIComponent(ticket) });
  vi.stubGlobal('location', { protocol: 'https:' });
};
afterEach(() => vi.unstubAllGlobals());

describe('an expired sign-in', () => {
  const told = vi.fn();
  onSignedOutDo(told);

  it('is reported when Proxmox refuses the ticket in use', async () => {
    told.mockClear();
    cookie('PVE:root@pam:OLD');
    setTransport(async () => ({ status: 401, json: {} }));
    expect(await opt('/version')).toBeNull();
    expect(told).toHaveBeenCalledTimes(1);
  });

  it('is not reported by a late refusal of the ticket before it', async () => {
    told.mockClear();
    cookie('PVE:root@pam:OLD2');
    setTransport(async () => {
      cookie('PVE:root@pam:NEW'); // signed in again while this request waited
      return { status: 401, json: {} };
    });
    await opt('/version');
    expect(told).not.toHaveBeenCalled();
  });

  it('sends nothing more until signing in again, except for the realm list', async () => {
    cookie('PVE:root@pam:OLD3');
    const sent: string[] = [];
    let good = false;
    setTransport(async (_m, path) => {
      sent.push(path);
      if (path === '/access/domains') return { status: 200, json: { data: [] } };
      if (!good) return { status: 401, json: {} };
      return { status: 200, json: { data: path === '/access/ticket' ? { ticket: 'PVE:root@pam:NEW3', CSRFPreventionToken: 'x' } : 'data' } };
    });
    await opt('/cluster/resources');
    await opt('/cluster/resources');
    await renew().catch(() => {});
    expect(await opt('/access/domains')).toEqual([]);
    expect(sent).toEqual(['/cluster/resources', '/access/domains']);
    good = true;
    expect(await signIn('root', 'pw', 'pam')).toEqual({ ok: true });
    expect(await opt('/cluster/resources')).toBe('data');
  });
});

it('onWrite stops when its listener is removed', async () => {
  cookie('PVE:root@pam:AA');
  setTransport(async (_m, path) => ({ status: 200, json: { data: path === '/access/ticket' ? { ticket: 'PVE:root@pam:AB', CSRFPreventionToken: 'x' } : null } }));
  const f = vi.fn();
  const off = onWrite(f);
  await write('POST', '/x');
  off();
  await write('POST', '/x');
  expect(f).toHaveBeenCalledTimes(1);
});
