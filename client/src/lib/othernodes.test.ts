import { describe, expect, it } from 'vitest';
import { onOtherNodes } from './othernodes';

describe('links to the other nodes', () => {
  const l = [{ name: 'n1', ip: '10.0.0.1' }, { name: 'n2', ip: 'fd00::2' }], at = (hostname: string, port: string) => onOtherNodes(l, '/updates', { hostname, port, pathname: '/' });
  const hrefs = (c: ReturnType<typeof at>) => c.flatMap((x) => (x && typeof x === 'object' && 'href' in x && x.href ? [x.href] : []));
  it('keep the port of this page', () => expect(hrefs(at('n3.example', '8011'))).toEqual(['https://10.0.0.1:8011/#/updates', 'https://[fd00::2]:8011/#/updates']));
  it('also the usual one, when it is opened by address', () => expect(hrefs(at('10.0.0.3', ''))[0]).toBe('https://10.0.0.1:443/#/updates'));
  it('are only names behind a proxy', () => {
    const c = at('n3.example', '');
    expect(hrefs(c)).toEqual([]);
    expect(JSON.stringify(c)).toContain('n1'); expect(JSON.stringify(c)).toContain('the way you usually do');
  });
  it('say nothing without other nodes', () => expect(onOtherNodes([], '/', { hostname: 'a', port: '', pathname: '/' })).toEqual([]));
});
