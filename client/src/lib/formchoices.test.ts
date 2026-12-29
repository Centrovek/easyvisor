import { describe, expect, it, vi } from 'vitest';
import type { Opt, Vals } from './form.svelte';
import { choiceLoader } from './formchoices';

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('choices of a form field', () => {
  it('load again only when a value they looked at changes', async () => {
    const options = vi.fn(async (v: Vals): Promise<Opt[]> => [[v.node, v.node]]);
    const load = choiceLoader(), f = { k: 'storage', label: '', options }, apply = vi.fn();
    load(f, { name: '', node: 'n1' }, apply); await tick();
    load(f, { name: 'w', node: 'n1' }, apply); await tick();
    load(f, { name: 'we', node: 'n1' }, apply); await tick();
    expect(options).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledTimes(3); // so a value set meanwhile is still checked
    load(f, { name: 'we', node: 'n2' }, apply); await tick();
    expect(options).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenLastCalledWith([['n2', 'n2']]);
  });
  it('count values looked at after waiting, and copies of all values', async () => {
    const late = vi.fn(async (v: Vals): Promise<Opt[]> => { await tick(); return [[v.a, '']]; });
    const all = vi.fn(async (v: Vals): Promise<Opt[]> => { const c = { ...v }; return [[c.a, '']]; });
    const load = choiceLoader();
    for (const [k, options] of [['x', late], ['y', all]] as const) {
      load({ k, label: '', options }, { a: '1' }, () => {}); await tick(); await tick();
      load({ k, label: '', options }, { a: '2' }, () => {}); await tick(); await tick();
      expect(options).toHaveBeenCalledTimes(2);
    }
  });
  it('drop an answer that a newer question has overtaken', async () => {
    const answer: Record<string, (o: Opt[]) => void> = {};
    const load = choiceLoader(), got: string[] = [];
    const f = { k: 'iso', label: '', options: (v: Vals) => { const n = v.node; return new Promise<Opt[]>((r) => { answer[n] = r; }); } };
    load(f, { node: 'slow' }, (o) => got.push(o[0][0]));
    load(f, { node: 'fast' }, (o) => got.push(o[0][0]));
    answer.fast([['fast', '']]); await tick();
    answer.slow([['slow', '']]); await tick();
    expect(got).toEqual(['fast']);
  });
  it('ask again after a failure', async () => {
    const options = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue([['a', 'a']]);
    const load = choiceLoader(), f = { k: 's', label: '', options }, apply = vi.fn();
    load(f, {}, apply); await tick();
    load(f, {}, apply); await tick();
    expect(apply).toHaveBeenCalledWith([['a', 'a']]);
  });
});
