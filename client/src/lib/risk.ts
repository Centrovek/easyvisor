// Who has accepted that they use Easyvisor at their own risk (DISCLAIMER.md),
// kept in this browser for each server and user.

/** Goes up when the text changes enough to be read again. */
export const RISK = 1;
const KEY = 'ev_risk';
type Store = Pick<Storage, 'getItem' | 'setItem'>;
type Accepted = Record<string, { version: number; at: number }>;

function read(store: Store): Accepted {
  try {
    const x = JSON.parse(store.getItem(KEY) ?? '');
    return x && typeof x === 'object' && !Array.isArray(x) ? x : {};
  } catch { return {}; }
}
/** When this user accepted the text as it is now, or 0. */
export function riskAccepted(user: string, store: Store = localStorage): number {
  const all = read(store), a = Object.hasOwn(all, user) ? all[user] : undefined;
  return a && a.version >= RISK ? a.at : 0;
}
export function acceptRisk(user: string, store: Store = localStorage, now = Date.now()) {
  // in a browser that can't keep it, it is asked again next time
  try { store.setItem(KEY, JSON.stringify({ ...read(store), [user]: { version: RISK, at: now } })); } catch { /* full or blocked */ }
}
