import { describe, it, expect, vi } from 'vitest';

vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {} }); // read when the module loads
const { freeLabel } = await import('./consoles.svelte');
import { ENDED } from './terminal';

describe('console names', () => {
  it('takes the first free number', () => {
    expect(freeLabel('pve · shell', true, [])).toBe('pve · shell 1');
    expect(freeLabel('pve · shell', true, ['pve · shell 1', 'pve · shell 3'])).toBe('pve · shell 2');
    expect(freeLabel('pve · shell', true, ['pve · shell 3', 'pve · shell 2', 'pve · shell 1'])).toBe('pve · shell 4');
    expect(freeLabel('web', false, [])).toBe('web');
    expect(freeLabel('web', false, ['web'])).toBe('web 2');
  });
});

describe('a finished console', () => {
  it('says logout, and on another node ssh says it closed', () => {
    expect(ENDED.test('exit\r\nlogout\r\n')).toBe(true);
    expect(ENDED.test('\r\nlogout\r\nlogout\r\nConnection to 192.0.2.73 closed.\r\n')).toBe(true);
  });
  it('is not a shell that came back from an ssh of its own', () => {
    expect(ENDED.test('logout\r\nConnection to 10.0.0.5 closed.\r\nroot@pve:~# ')).toBe(false);
    expect(ENDED.test('Connection to 10.0.0.5 closed.\r\n')).toBe(false);
  });
});
