import { describe, it, expect, vi, afterEach } from 'vitest';
import { nameError, urlName, unpack, splitRef, sectionOpts, templateOpts, takes, addIso, addTemplate } from './downloads';
import { form, progressOf, runSubmit } from './form.svelte';
import { setTransport } from './api';

describe('file names', () => {
  it('takes only what Proxmox does for each kind', () => {
    expect(nameError('iso', 'debian-13.iso')).toBeUndefined();
    expect(nameError('iso', 'debian.tar.gz')).toMatch(/\.iso/);
    expect(nameError('iso', '../x.iso')).toMatch(/folders/);
    for (const n of ['a.tar.gz', 'a.tar.xz', 'a.tar.zst', 'a.tar']) expect(nameError('vztmpl', n)).toBeUndefined();
    expect(nameError('vztmpl', 'a.zst')).toMatch(/\.tar/);
  });
  it('reads the name from a URL', () => {
    expect(urlName('https://x.test/a/debian%2013.iso?mirror=1')).toBe('debian 13.iso');
    expect(urlName('not a url')).toBe('');
  });
  it('unpacks a compressed ISO but not a template', () => {
    expect(unpack('iso', 'opnsense.img.bz2')).toEqual({ name: 'opnsense.img', compression: 'bz2' });
    expect(unpack('vztmpl', 'a.tar.zst')).toEqual({ name: 'a.tar.zst', compression: '' });
  });
});

describe('OCI references', () => {
  it('splits off the tag, not the registry port', () => {
    expect(splitRef('docker.io/library/nginx:1.27')).toEqual({ image: 'docker.io/library/nginx', tag: '1.27' });
    expect(splitRef('reg.lan:5000/app')).toEqual({ image: 'reg.lan:5000/app', tag: '' });
    expect(splitRef('docker://reg.lan:5000/app:v2')).toEqual({ image: 'reg.lan:5000/app', tag: 'v2' });
  });
});

describe('template list', () => {
  const l = [
    { template: 't.tar.gz', package: 'turnkey-wp', version: '18', section: 'turnkeylinux' },
    { template: 'd13.tar.zst', package: 'debian-13-standard', version: '13.1-2', section: 'system' },
    { template: 'd9.tar.zst', package: 'debian-9-standard', version: '9.1', section: 'system' },
  ];
  it('puts operating systems first', () => expect(sectionOpts(l).map((x) => x[0])).toEqual(['system', 'turnkeylinux']));
  it('lists one section, in number order', () => expect(templateOpts(l, 'system')).toEqual([['d9.tar.zst', 'debian-9-standard 9.1'], ['d13.tar.zst', 'debian-13-standard 13.1-2']]));
  it('knows which storages take them', () => { expect(takes('iso,vztmpl', 'iso')).toBe(true); expect(takes('backup', 'iso')).toBe(false); });
});

describe('task progress', () => {
  it('prefers a percentage, else the last line', () => {
    expect(progressOf(['downloading x', '  32768K ........ 42% 11.2M 3s'])).toBe('42%');
    expect(progressOf(['Copying blob sha256:abc', ''])).toBe('Copying blob sha256:abc');
    expect(progressOf(['TASK OK'])).toBe('');
  });
});

describe('uploading to another node than the connected one', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
  // Proxmox runs the copy on the connected node (node1), whichever node was picked (node3)
  const UPID = 'UPID:node1:0001:0002:0003:imgcopy::root@pam:';
  it.each([['ISO', addIso, 'a.iso'], ['template', addTemplate, 'a.tar.zst']] as const)('follows the %s task where it runs', async (_, open, name) => {
    vi.useFakeTimers();
    vi.stubGlobal('document', { cookie: 'PVEAuthCookie=PVE%3Aroot%40pam%3AAA' });
    vi.stubGlobal('location', { protocol: 'https:' });
    let sentTo = '';
    vi.stubGlobal('XMLHttpRequest', class {
      upload = {}; status = 200; response = { data: UPID }; onload = () => {};
      open(_m: string, url: string) { sentTo = url; }
      setRequestHeader() {}
      send() { this.onload(); }
    });
    const asked: string[] = [];
    setTransport(async (method, path) => {
      if (path === '/access/ticket') return { status: 200, json: { data: { ticket: 'PVE:root@pam:AA', CSRFPreventionToken: 't' } } };
      if (method === 'GET') asked.push(path);
      return path.startsWith('/nodes/node1/') ? { status: 200, json: { data: path.includes('/log') ? [] : { status: 'stopped', exitstatus: 'OK' } } } : { status: 500, json: { message: 'unable to open file' } };
    });
    open({ storage: 'local', nodes: ['node1', 'node3'] });
    const done = runSubmit(form.spec!, { src: 'upload', node: 'node3', file: name, name: '' }, { files: { file: new File(['x'], name) }, say: () => {}, onCancel: () => {} });
    await vi.advanceTimersByTimeAsync(3000);
    expect(sentTo).toBe('/api2/json/nodes/node3/storage/local/upload');
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.filter((p) => !p.startsWith('/nodes/node1/tasks/'))).toEqual([]);
    expect(await done).toEqual({ show: undefined });
  });
});
