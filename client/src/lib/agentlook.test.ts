import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// A page that loads its data through the agent loads again after every write and every 15 seconds.
// Each look for an agent opens a login shell, so it must not lead to the next one.
let shells: string[], boot: string | null, sockets: { close: () => void; readyState: number }[], actions: string[];
class Socket {
  static OPEN = 1;
  readyState = 1; onopen?: () => void; onmessage?: (e: { data: string }) => void; onclose?: () => void;
  constructor() { sockets.push(this); setTimeout(() => { this.onopen?.(); this.onmessage?.({ data: 'OKroot@n1:~# ' }); }, 5); }
  send(m: string) {
    const typed = /^0:\d+:([A-Za-z0-9+/=]+)\n$/.exec(m)?.[1];
    if (typed && atob(typed).startsWith('exec ')) {
      const hello = btoa(JSON.stringify({ hello: { version: boot, node: 'n1', user: 'root', actions, idle: 1 } }));
      setTimeout(() => this.onmessage?.({ data: `\x1eEV:${hello}\r\n` }), 5);
    } else if (m.startsWith('0:') && boot && m.includes('EV')) { const b = boot; setTimeout(() => this.onmessage?.({ data: `\x1eEV:boot ${b}\r\n` }), 5); }
  }
  close() { if (this.readyState === 1) { this.readyState = 3; this.onclose?.(); } }
}
let A: typeof import('./api');
let R: typeof import('./agent.svelte');
let B: typeof import('./rebuild.svelte');
let stop = () => {};
beforeEach(async () => {
  vi.useFakeTimers();
  shells = []; sockets = []; boot = 'none'; actions = ['roll_status'];
  const kept: Record<string, string> = {};
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => { kept[k] = v; }, removeItem: (k: string) => { delete kept[k]; } });
  vi.stubGlobal('document', { cookie: 'PVEAuthCookie=' + encodeURIComponent('PVE:root@pam:X'), hidden: false, addEventListener() {}, removeEventListener() {}, documentElement: {} });
  vi.stubGlobal('location', { protocol: 'https:', host: 'n2:8006', hash: '', pathname: '/' });
  vi.stubGlobal('WebSocket', Socket);
  vi.resetModules();
  A = await import('./api');
  A.setTransport(async (_m, path) => {
    if (path.endsWith('/termproxy')) shells.push(path);
    return { status: 200, json: { data: path === '/access/ticket' ? { ticket: 'PVE:root@pam:X', CSRFPreventionToken: 'c' } : { port: 1, ticket: 't', user: 'root@pam' } } };
  });
  R = await import('./agent.svelte'); B = await import('./rebuild.svelte');
});
afterEach(() => { stop(); vi.useRealTimers(); vi.unstubAllGlobals(); });
/** What live() in guest.svelte.ts does. */
function live(load: () => Promise<unknown>) {
  const go = () => void load().catch(() => {});
  go();
  const a = A.poll(go, 15000), b = A.onWrite(A.settled(go, 600));
  stop = () => { a(); b(); };
}

it('opening a shell does not count as a change', async () => {
  const f = vi.fn(), off = A.onWrite(f);
  await A.write('POST', '/nodes/n1/termproxy'); await A.write('POST', '/nodes/n1/qemu/100/vncproxy');
  expect(f).not.toHaveBeenCalled();
  await A.write('POST', '/nodes/n1/apt/update');
  expect(f).toHaveBeenCalledTimes(1);
  off();
});
it('the rebuild page opens no shell by itself where no agent is known', async () => {
  live(() => B.readSaved('n1'));
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(shells).toHaveLength(0);
});
it('an agent that is gone is looked for once', async () => {
  const keep = await import('./keep');
  keep.rememberAgent('n1', '99.0.0');
  live(() => B.readSaved('n1'));
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(shells).toHaveLength(1); expect(keep.agentSeen('n1')).toBeUndefined();
});
it('one that is too old is not started, and stays known', async () => {
  const keep = await import('./keep');
  keep.rememberAgent('n1', '0.1.0');
  live(() => B.readSaved('n1'));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(shells).toHaveLength(0); expect(keep.agentSeen('n1')).toBe('0.1.0');
});
it('a shell that does not answer is tried less and less often', async () => {
  (await import('./keep')).rememberAgent('n1', '99.0.0'); boot = null;
  live(() => B.readSaved('n1'));
  await vi.advanceTimersByTimeAsync(30 * 60_000);
  expect(shells.length).toBeGreaterThan(2); expect(shells.length).toBeLessThan(10);
});
it('a page that must find out looks once', async () => {
  live(() => R.lookAgent('n1', true));
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(shells).toHaveLength(1);
});
it('an older agent does for what it can, and is replaced for the rest after asking', async () => {
  (await import('./keep')).rememberAgent('n1', '0.5.1'); boot = '0.5.1';
  const yes = R.lookAgent('n1', true, '0.3.0');
  await vi.advanceTimersByTimeAsync(5000);
  expect([await yes, R.agents.n1?.version, await R.lookAgent('n1')]).toEqual([true, '0.5.1', false]);
  const ask = vi.fn(async () => false), no = R.startAgent('n1', ask);
  await vi.advanceTimersByTimeAsync(5000);
  expect([await no, shells.length, sockets[0].readyState]).toEqual([false, 2, 3]);
  expect(ask).toHaveBeenCalledWith('update', '0.5.1');
});
it('waiting for an older agent that is being started does not count as having a new one', async () => {
  (await import('./keep')).rememberAgent('n1', '0.5.1'); boot = '0.5.1';
  const ask = vi.fn(async () => false), look = R.lookAgent('n1', true, '0.3.0'), no = R.startAgent('n1', ask);
  await vi.advanceTimersByTimeAsync(10000);
  expect([await look, await no]).toEqual([true, false]);
  expect(ask).toHaveBeenCalledTimes(1);
});

// Served by Easyvisor's own web server on n1, which does the agent's actions itself.
const own: { path: string; body: any; token?: string }[] = [];
function serve(version: string, answer: (body: any) => { status: number; json: any }) {
  own.length = 0;
  vi.stubEnv('MODE', 'web');
  vi.stubGlobal('fetch', async (path: string, init: any) => {
    const hello = path.endsWith('/hello');
    if (!hello) own.push({ path, body: JSON.parse(init.body), token: init.headers.CSRFPreventionToken });
    const a = hello ? { status: 200, json: { mode: 'replacement', node: 'n1', agent: version, actions: ['unlock', 'shells', 'roll_status'] } } : answer(JSON.parse(init.body));
    return { ok: a.status === 200, status: a.status, json: async () => a.json };
  });
  return () => vi.unstubAllEnvs();
}
it('the web server does what the agent does on its own node, without a shell or a question', async () => {
  const off = serve('99.0.0', (b) => (b.params.vmid === '101' ? { status: 200, json: { data: { was: 'backup' } } } : { status: 500, json: { message: "Container 102 isn't on this node." } }));
  const ask = vi.fn(async () => false);
  expect(await R.startAgent('n1', ask)).toBe(true);
  expect(await R.agentDo('n1', 'unlock', { vmid: '101', lock: 'backup' })).toEqual({ was: 'backup' });
  await expect(R.agentDo('n1', 'unlock', { vmid: '102', lock: 'backup' })).rejects.toThrow("Container 102 isn't on this node.");
  expect(own[0]).toEqual({ path: '/easyvisor/v1/do', body: { do: 'unlock', node: 'n1', params: { vmid: '101', lock: 'backup' } }, token: 'c' });
  expect([shells.length, ask.mock.calls.length, R.agents.n1, await R.lookAgent('n1')]).toEqual([0, 0, undefined, true]);
  expect(R.actionsOn('n1')).toContain('shells');
  // Another node still needs the agent.
  const no = R.startAgent('n2', ask);
  await vi.advanceTimersByTimeAsync(5000);
  expect([await no, shells, R.actionsOn('n2')]).toEqual([false, ['/nodes/n2/termproxy'], []]);
  off();
});
it("the web server's copy of the agent can be too old, and then the agent is offered", async () => {
  const off = serve('0.5.1', () => ({ status: 200, json: { data: [] } }));
  expect(await R.startAgent('n1', async () => false, '0.3.0')).toBe(true);
  boot = '0.5.1';
  const ask = vi.fn(async () => false), no = R.startAgent('n1', ask);
  await vi.advanceTimersByTimeAsync(5000);
  expect([await no, ask.mock.calls]).toEqual([false, [['update', '0.5.1']]]);
  off();
});
it('the extension never asks for a web server', async () => {
  const f = vi.fn(); vi.stubGlobal('fetch', f);
  await R.lookAgent('n1');
  expect(f).not.toHaveBeenCalled();
});
