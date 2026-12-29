import { describe, expect, it } from 'vitest';
import { acceptRisk, RISK, riskAccepted } from './risk';

const store = (start?: string) => {
  let v = start ?? null;
  return { getItem: () => v, setItem: (_: string, x: string) => { v = x; } };
};
describe('accepting the risk', () => {
  it('counts for one user, and is asked again when the text changes', () => {
    const s = store();
    expect(riskAccepted('root@pam', s)).toBe(0);
    acceptRisk('root@pam', s, 5);
    acceptRisk('ann@pve', s, 7);
    expect([riskAccepted('root@pam', s), riskAccepted('ann@pve', s), riskAccepted('bob@pve', s)]).toEqual([5, 7, 0]);
    expect(riskAccepted('root@pam', store(JSON.stringify({ 'root@pam': { version: RISK - 1, at: 5 } })))).toBe(0);
  });
  it('asks when what was kept is unreadable', () => {
    for (const x of ['', 'x', 'null', '[]', '{"root@pam":null}']) expect(riskAccepted('root@pam', store(x))).toBe(0);
    expect(riskAccepted('constructor', store('{}'))).toBe(0);
  });
  it('goes on when the browser keeps nothing', () => {
    expect(() => acceptRisk('root@pam', { getItem: () => null, setItem: () => { throw new Error('full'); } })).not.toThrow();
  });
});
