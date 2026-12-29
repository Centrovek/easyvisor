import { describe, it, expect } from 'vitest';
import { cpuType, buildCpuType, cpuTypes, readFlags, buildFlags, cpuListCheck, limitCheck, weightCheck, buildAudio, hasSpice, readRng, buildRng, shareName, buildShare } from './hardware';
import { pendingChanges } from './pending';

describe('CPU type', () => {
  it('reads both ways Proxmox stores it', () => {
    expect(cpuType('host,flags=+aes')).toBe('host');
    expect(cpuType('flags=+aes,cputype=host')).toBe('host');
    expect(cpuType(undefined)).toBe('');
  });
  it('changes only the type', () => {
    expect(buildCpuType('host,hidden=1,flags=+aes', 'x86-64-v3')).toBe('x86-64-v3,hidden=1,flags=+aes');
    expect(buildCpuType('cputype=host,flags=+aes', 'host')).toBe('cputype=host,flags=+aes');
    expect(buildCpuType('host,flags=+aes', '')).toBe('flags=+aes');
    expect(buildCpuType('host', '')).toBe('');
    expect(buildCpuType(undefined, 'host')).toBe('host');
  });
  it('lists the usual types, then custom models, then real CPUs by maker', () => {
    const l = cpuTypes([{ name: 'EPYC', vendor: 'AuthenticAMD' }, { name: 'qemu64', vendor: 'default' }, { name: 'Haswell', vendor: 'GenuineIntel' }, { name: 'kvm64', vendor: 'default' }, { name: 'custom-lab', custom: 1, vendor: 'GenuineIntel' }, { name: 'host', vendor: 'default' }, { name: 'x86-64-v3', abstract: 1 }]);
    expect(l.map(([x]) => x)).toEqual(['', 'host', 'x86-64-v3', 'custom-lab', 'EPYC', 'Haswell', 'qemu64']);
    expect(l.find(([x]) => x === 'custom-lab')?.[1]).toBe('lab (custom model)');
  });
  it('still offers the usual ones when the list cannot be read', () => expect(cpuTypes(null).map(([x]) => x)).toContain('host'));
});

describe('CPU flags', () => {
  it('reads and keeps an untouched setting as it was', () => {
    expect(readFlags('host,flags=+aes;-pcid')).toEqual({ aes: '+', pcid: '-' });
    expect(buildFlags('host,flags=-pcid;+aes', { aes: '+', pcid: '-', ssbd: '' })).toBe('host,flags=-pcid;+aes');
    expect(buildFlags(undefined, { aes: '' })).toBe('');
  });
  it('sets, flips and clears', () => {
    expect(buildFlags('host,flags=+aes;-pcid', { aes: '-', pcid: '', ssbd: '+' })).toBe('host,flags=-aes;+ssbd');
    expect(buildFlags('host,flags=+aes,hidden=1', { aes: '' })).toBe('host,hidden=1');
    expect(buildFlags('', { 'nested-virt': '+' })).toBe('flags=+nested-virt');
  });
});

describe('CPU limits', () => {
  it('checks the CPU list', () => {
    expect(cpuListCheck('0-3,8', 16)).toBeUndefined();
    expect(cpuListCheck('0-3,8', 8)).toMatch(/0 to 7/);
    expect(cpuListCheck('3-1')).toMatch(/backwards/);
    for (const x of ['a', '1,,2', '1-', '']) expect(cpuListCheck(x)).toBeTruthy();
  });
  it('takes part of a core, up to the maximum', () => {
    expect(limitCheck(128)('1.5')).toBeUndefined();
    for (const x of ['129', '-1', '1,5']) expect(limitCheck(128)(x)).toBeTruthy();
  });
  it('accepts a saved weight that is now out of range', () => {
    expect(weightCheck(1024000, 1)('1024000')).toBeUndefined();
    expect(weightCheck(undefined, 1)('10001')).toBeTruthy();
    expect(weightCheck(undefined, 8)('4')).toBeTruthy();
  });
});

describe('audio', () => {
  it('writes the driver only when it differs from what is saved', () => {
    expect(buildAudio('device=AC97', { audio: 'AC97', sound: 'spice' })).toBe('device=AC97');
    expect(buildAudio('', { audio: 'ich9-intel-hda', sound: 'none' })).toBe('device=ich9-intel-hda,driver=none');
    expect(buildAudio('device=AC97,driver=none', { audio: 'intel-hda', sound: 'spice' })).toBe('device=intel-hda,driver=spice');
  });
  it('knows which displays bring SPICE', () => {
    for (const x of ['qxl', 'qxl2,memory=32', 'virtio', 'type=virtio-gl']) expect(hasSpice(x)).toBe(true);
    for (const x of [undefined, 'std', 'serial0', 'none']) expect(hasSpice(x)).toBe(false);
  });
});

describe('random number generator', () => {
  it('shows the hidden limit, and no limit as empty', () => {
    expect(readRng('source=/dev/urandom')).toEqual({ source: '/dev/urandom', max: '1024', period: '' });
    expect(readRng('/dev/hwrng,max_bytes=0').max).toBe('');
    expect(readRng('/dev/hwrng').source).toBe('/dev/hwrng');
  });
  it('writes what changed', () => {
    expect(buildRng('', { source: '/dev/urandom', max: '1024', period: '' })).toBe('source=/dev/urandom');
    expect(buildRng('/dev/urandom', { source: '/dev/urandom', max: '1024', period: '' })).toBe('/dev/urandom');
    expect(buildRng('source=/dev/urandom,max_bytes=1024,period=1000', { source: '/dev/random', max: '', period: '500' })).toBe('source=/dev/random,max_bytes=0,period=500');
  });
});

describe('shared folders', () => {
  const v = { folder: 'media', cache: 'auto', acl: '', xattr: '', directio: '' };
  it('reads and writes the name either way', () => {
    expect(shareName('media,cache=always')).toBe('media');
    expect(shareName('dirid=media')).toBe('media');
    expect(buildShare('dirid=media,cache=auto', v)).toBe('dirid=media,cache=auto');
    expect(buildShare('', { ...v, cache: 'never', directio: '1' })).toBe('media,cache=never,direct-io=1');
  });
  it('changes the folder and keeps the rest', () => expect(buildShare('dirid=media,expose-xattr=1', { ...v, folder: 'docs', xattr: '1' })).toBe('docs,expose-xattr=1'));
  it('leaves the attributes alone while access lists include them', () => expect(buildShare('media,expose-xattr=1', { ...v, acl: '1' })).toBe('media,expose-xattr=1,expose-acl=1'));
});

it('names the new settings in the list of waiting changes', () => {
  expect(pendingChanges([{ key: 'virtiofs0', pending: 'media' }, { key: 'cpulimit', value: 1, pending: 2 }]).map((p) => [p.label, p.now, p.next])).toEqual([['CPU limit (cores)', '1', '2'], ['Shared folder virtiofs0', 'not there', 'media']]);
});
