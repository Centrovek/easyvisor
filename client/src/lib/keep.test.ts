import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AGENT_SOURCE } from './agentproto';
import { closeText, KEEP_MARK, keepLine, keepRequest, keepTime, keptState, newKeep, nodeKeeps, rememberAgent } from './keep';

const k = { id: 'abc123', secs: 3600, wait: true };

describe('kept shells', () => {
  it('starts with an hour, and not while a task runs', () => {
    const n = newKeep();
    expect(n).toMatchObject({ secs: 3600, wait: true });
    expect(n.id).toMatch(/^[a-z0-9]{12}$/);
    expect(newKeep({ secs: 0 }).secs).toBe(0);
  });
  it('types a line the agent takes', () => {
    expect(keepLine({ ...k, secs: 0, wait: false })).toBe(' /opt/easyvisor/easyvisor-agent shell abc123 0 0 && exit\r');
    expect(keepLine(k)).toContain(KEEP_MARK);
    expect(AGENT_SOURCE).toContain("$cmd eq 'shell'");
  });
  it('asks in the middle of typing, in one line', () => {
    const r = keepRequest({ end: true });
    expect(r).toMatch(/^\x1eEV:[A-Za-z0-9+/=]+\n$/);
    expect(JSON.parse(atob(r.slice(4).trim()))).toEqual({ shell: { end: true } });
  });
  it('says what closing does', () => {
    expect(closeText(undefined, 'pve1')).toMatch(/anything running in it stops/);
    expect(closeText({ ...k, secs: 0, wait: false }, 'pve1')).toBe(closeText(undefined, 'pve1'));
    expect(closeText({ ...k, secs: 0 }, 'pve1')).toMatch(/as soon as nothing started in it/);
    expect(closeText(k, 'pve1')).toMatch(/stays on pve1 for 1 hour, and longer while/);
    expect(closeText({ ...k, secs: 900, wait: false }, 'pve1')).toMatch(/for 15 minutes\. Then it ends/);
    expect(keepTime(7200)).toBe('120 minutes');
  });
  it('says where a kept shell stands', () => {
    const s = { id: 'a', started: 0, closed: 100, now: 100, secs: 900, wait: 1, tasks: [] as string[] };
    expect(keptState({ ...s, closed: null })).toBe('open in a window');
    expect(keptState(s)).toBe('closed, ends in 15 min');
    expect(keptState({ ...s, tasks: ['apt'] })).toMatch(/or when its task is done/);
    expect(keptState({ ...s, now: 2000, tasks: ['apt'] })).toBe('closed, ends when its task is done');
    expect(keptState({ ...s, now: 2000, tasks: ['apt'], wait: 0 })).toBe('ending');
  });
});

describe('which nodes keep shells', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (x: string) => m.get(x) ?? null, setItem: (x: string, v: string) => void m.set(x, v) });
  });
  it('remembers the agent, if it is new enough', () => {
    expect(nodeKeeps('a')).toBe(false);
    rememberAgent('a', '0.1.0');
    expect(nodeKeeps('a')).toBe(false);
    rememberAgent('a', '0.10.0');
    expect(nodeKeeps('a')).toBe(true);
    rememberAgent('a', null);
    expect(nodeKeeps('a')).toBe(false);
  });
});
