import { afterEach, expect, it, vi } from 'vitest';
import { appOf, details, iconFile, iconName, iconSrcs, type Script } from './scripts';

afterEach(() => vi.unstubAllGlobals());

it('takes only container scripts without a size for retired ones', async () => {
  vi.stubGlobal('fetch', async () => new Response('#!/usr/bin/env bash\nAPP="X"\n'));
  const s = (kind: Script['kind'], path: string) => ({ kind, slug: 'x', name: 'X', path, cats: [] }) as unknown as Script;
  expect((await details('a', s('ct', 'ct/x.sh'))).retired).toBe(true);
  for (const kind of ['vm', 'addon', 'pve'] as const) expect((await details('a', s(kind, `${kind}/x.sh`))).retired).toBe(false);
});

it('knows the app and its icon from the notes of any age, without asking anyone', () => {
  const at = (slug: string) => `<a href='https://community-scripts.org/scripts/${slug}'>`;
  expect(appOf('lxc', { tags: 'community-script', hostname: 'dns1', description: `<h2>Adguard LXC</h2>${at('adguard')}` })).toEqual({ name: 'AdGuard Home', icon: 'adguard-home' });
  expect(appOf('lxc', { hostname: 'dns1', description: "<a href='https://Helper-Scripts.com'></a><h2 style='x'>Adguard LXC</h2>" })?.icon).toBe('adguard-home');
  expect(appOf('qemu', { tags: 'community-script', name: 'ha', description: `<h2>Homeassistant OS VM</h2>${at('haos-vm')}` })?.icon).toBe('home-assistant');
  expect(appOf('lxc', { tags: 'community-script', hostname: 'q', description: at('brand-new-app') })).toEqual({ name: 'Brand New App', icon: 'brand-new-app' });
  expect(appOf('lxc', { hostname: 'vikunja', description: 'my own notes' })).toBeNull();
});

it("names an icon's file as its makers do", () => {
  expect([iconFile('vikunja'), iconFile('x.png')]).toEqual(['vikunja.webp', 'x.png']);
  expect(iconSrcs('vikunja').at(-1)).toBe('https://cdn.jsdelivr.net/gh/selfhst/icons@main/webp/vikunja.webp');
  const s = (slug: string, icon?: string) => iconName({ slug, icon } as Script);
  expect([s('alpine-new'), s('new-vm'), s('new', 'x.png')]).toEqual(['new', 'new', 'x.png']);
});
