import { describe, expect, it } from 'vitest';
import { CLUSTER_OPTS, GUEST_OPTS, joinRate, splitRate } from './fwoptions';
import { optParams, optValue, type FwOpt } from './nodefw';

const same = (opts: FwOpt[], cfg: any) => Object.fromEntries(opts.map((o) => { const v = optValue(o, cfg).value; return [o.k, o.kind === 'bool' && v === '0' ? '' : v]; }));
const save = (cfg: any, change: Record<string, string>) => joinRate(cfg, optParams(splitRate(cfg), { ...same(CLUSTER_OPTS, splitRate(cfg)), ...change }, CLUSTER_OPTS));

describe('cluster options', () => {
  it('sends nothing when nothing changed', () => {
    expect(save({}, {})).toEqual({});
    expect(save({ log_ratelimit: '1,burst=9', policy_in: 'DROP' }, {})).toEqual({});
  });
  it('sends a policy, and removes one put back to its default', () => {
    expect(save({}, { policy_in: 'REJECT' })).toEqual({ policy_in: 'REJECT' });
    expect(save({ policy_out: 'DROP' }, { policy_out: 'ACCEPT' })).toEqual({ delete: 'policy_out' });
  });
  it('keeps the rest of the log limit when one part changes', () => {
    expect(save({ log_ratelimit: 'enable=1,burst=9,rate=2/minute' }, { rate_rate: '5/hour' })).toEqual({ log_ratelimit: 'enable=1,burst=9,rate=5/hour' });
    expect(save({ log_ratelimit: 'enable=1,burst=9' }, { rate_enable: '' })).toEqual({ log_ratelimit: 'enable=0,burst=9' });
    expect(save({}, { rate_burst: '0' })).toEqual({ log_ratelimit: 'enable=1,burst=0' });
  });
});

describe('guest options', () => {
  const go = (cfg: any, change: Record<string, string>) => optParams(cfg, { ...same(GUEST_OPTS, cfg), ...change }, GUEST_OPTS);
  it('blocks incoming traffic unless told otherwise', () => expect(optValue(GUEST_OPTS[0], {})).toEqual({ value: 'DROP', changed: false }));
  it('writes DHCP out both ways', () => {
    expect(go({}, { dhcp: '' })).toEqual({ dhcp: '0' });
    expect(go({ dhcp: 0 }, { dhcp: '1' })).toEqual({ dhcp: '1' });
  });
});
