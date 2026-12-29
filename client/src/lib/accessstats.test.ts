import { describe, it, expect } from 'vitest';
import { bucketFor, coverage, partsOf, roundUp, share, statsQuery, statusText, type Stats } from './accessstats';

const f = { q: '', method: '', only: '' as const, hours: 24 };
describe('access log statistics', () => {
  it('picks round bars, at most 100', () => {
    expect([3600, 86400, 604800].map(bucketFor)).toEqual([60, 900, 7200]);
    for (const s of [1, 59, 3601, 1e6, 1e9]) expect(s / bucketFor(s)).toBeLessThanOrEqual(100);
  });
  it('asks for the same requests as the log', () => expect(statsQuery({ ...f, q: 'x', only: 'errors' }, 100000)).toBe('search=x&min-status=400&since=13600&until=100000&bucket=900'));
  it('starts "everything" where the log starts', () => expect(statsQuery({ ...f, hours: 0 }, 100000, 96401)).toBe('since=96401&until=100000&bucket=60'));
  it('keeps to a picked bar', () => expect(statsQuery({ ...f, pick: { span: [900, 1799] } }, 100000, 5)).toBe('since=900&until=1799&bucket=10'));
  it('splits a bar', () => expect(partsOf({ requests: 10, 'client-errors': 3, 'server-errors': 1, unauthenticated: 2 })).toEqual({ ok: 6, refused: 3, failed: 1 }));
  it('rounds the scale up to an even number', () => expect([0, 3, 5, 10, 11, 37, 45, 99, 101, 450].map(roundUp)).toEqual([4, 4, 10, 10, 20, 40, 50, 100, 200, 500]));
  it('shows shares honestly', () => expect([[0, 5], [1, 5000], [5, 100], [1, 3], [9999, 10000], [5, 5], [1, 0]].map(([a, b]) => share(a, b))).toEqual(['0%', '<0.1%', '5%', '33%', '>99.9%', '100%', '0%']));
  it('names results', () => expect([statusText('401'), statusText('418'), statusText()]).toEqual(['401 not signed in', '418', 'unknown']));
  it('says what is left out', () => {
    const s = { complete: 1, 'invalid-lines': 0 } as Stats;
    expect(coverage(s)).toEqual([]);
    expect(coverage({ ...s, complete: 0, stopped: 'read-budget' })[0]).toContain('newest part');
    expect(coverage({ ...s, complete: 0, stopped: 'damaged', gaps: [{ file: 'access.log.3.gz' }] })[0]).toContain('access.log.3.gz');
    expect(coverage({ ...s, 'dated-copies': ['access.log-20261201'], 'invalid-lines': 1 })).toHaveLength(2);
  });
});
