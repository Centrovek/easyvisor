import { describe, it, expect } from 'vitest';
import { assess, originsFor, scriptId, type Probe } from './connect';

const base: Probe = {
  origin: 'https://pve.example.com:8006',
  hostname: 'pve.example.com',
  protocol: 'https:',
  title: 'pve - Proxmox Virtual Environment',
  hasPveObjects: true,
  realms: [{ realm: 'pam', type: 'pam' }, { realm: 'pve', type: 'pve' }],
  signedIn: true,
  user: 'root@pam',
  agent: null,
};

describe('assess: who gets on the allowlist', () => {
  it('accepts a signed-in Proxmox VE server without the agent as client only', () => {
    expect(assess(base)).toEqual({ ok: true, mode: 'client', agentVersion: undefined, features: [], user: 'root@pam' });
  });
  it('records the agent when it answers', () => {
    const v = assess({ ...base, agent: { mode: 'enhanced', version: '0.2.0', features: ['shells'] } });
    expect(v).toMatchObject({ ok: true, mode: 'enhanced', agentVersion: '0.2.0', features: ['shells'] });
    expect(assess({ ...base, agent: { mode: 'replacement' } })).toMatchObject({ ok: true, mode: 'replacement' });
  });
  it('refuses plain HTTP', () => {
    expect(assess({ ...base, protocol: 'http:' })).toMatchObject({ ok: false, step: 'https' });
  });
  it("refuses sites that aren't Proxmox VE", () => {
    expect(assess({ ...base, realms: null })).toMatchObject({ ok: false, step: 'proxmox' });
    expect(assess({ ...base, realms: [{ name: 'x' }] })).toMatchObject({ ok: false, step: 'proxmox' });
    expect(assess({ ...base, realms: [] })).toMatchObject({ ok: false, step: 'proxmox' });
  });
  it("refuses a Proxmox server's other pages that aren't the stock UI", () => {
    expect(assess({ ...base, hasPveObjects: false, title: 'Something else' })).toMatchObject({ ok: false, step: 'proxmox' });
  });
  it('refuses until the user has a valid login', () => {
    expect(assess({ ...base, signedIn: false })).toMatchObject({ ok: false, step: 'login' });
    expect(assess({ ...base, user: null })).toMatchObject({ ok: false, step: 'login' });
  });
  it('checks HTTPS, then Proxmox, then the login, in that order', () => {
    expect(assess({ ...base, protocol: 'http:', realms: null, signedIn: false })).toMatchObject({ step: 'https' });
    expect(assess({ ...base, realms: null, signedIn: false })).toMatchObject({ step: 'proxmox' });
  });
});

describe('allowlist entries', () => {
  it('asks for the page and the agent port on the same host only', () => {
    expect(originsFor('https://pve.example.com:8006', 'pve.example.com')).toEqual(['https://pve.example.com:8006/*', 'https://pve.example.com:8010/*']);
  });
  it('gives each site its own content-script id', () => {
    expect(scriptId('https://a.example.com:8006')).not.toEqual(scriptId('https://b.example.com:8006'));
    expect(scriptId('https://pve-1.example.com')).not.toEqual(scriptId('https://pve.1.example.com'));
  });
});
