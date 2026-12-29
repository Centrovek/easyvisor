// Changes saved to a guest's configuration that it doesn't use yet, because it
// is running and they need a restart. Proxmox decides which changes those are;
// this only reads its list (GET …/pending) and words it.
import { parse } from './devices';

export type Pending = { key: string; label: string; now: string; next: string };

const DEVICE = /^(scsi|virtio|sata|ide|efidisk|tpmstate|mp|rootfs|net|unused|usb|hostpci|dev|serial|parallel|audio|rng|virtiofs)\d*$/;
const KINDS: Record<string, string> = { scsi: 'Disk', virtio: 'Disk', sata: 'Disk', ide: 'Disk', efidisk: 'EFI disk', tpmstate: 'TPM', net: 'Network card', usb: 'USB', hostpci: 'PCI', dev: 'Device', unused: 'Unused disk', serial: 'Serial port', ipconfig: 'Address of card', audio: 'Audio device', rng: 'Random numbers', virtiofs: 'Shared folder' };
const NAMES: Record<string, string> = {
  rootfs: 'Root disk', cores: 'CPU cores', sockets: 'CPU sockets', cpu: 'CPU type', vcpus: 'Cores switched on', cpulimit: 'CPU limit (cores)', cpuunits: 'CPU weight', affinity: 'Run only on CPUs', memory: 'Memory (MB)', swap: 'Swap (MB)', balloon: 'Minimum memory (MB)', name: 'Name', hostname: 'Hostname',
  nameserver: 'DNS servers', searchdomain: 'DNS search domain', agent: 'Guest agent', boot: 'Boot order', bios: 'BIOS', machine: 'Machine', vga: 'Display', scsihw: 'SCSI controller', hotplug: 'Hotplug', features: 'Features',
  ostype: 'Operating system', startup: 'Start order', onboot: 'Start at boot', protection: 'Protection', numa: 'NUMA', tablet: 'Exact mouse pointer', acpi: 'ACPI', kvm: 'KVM hardware virtualization', freeze: 'Stay paused at start',
  localtime: 'Hardware clock in local time', startdate: 'Clock starts at', smbios1: 'Hardware identity', spice_enhancements: 'SPICE options', vmstatestorage: 'Save memory on', 'amd-sev': 'AMD memory encryption', 'intel-tdx': 'Intel memory encryption',
  cmode: 'Console mode', tty: 'Login terminals', console: 'Boot console', entrypoint: 'Start command', env: 'Environment variables',
  ciuser: 'Cloud-Init user', cipassword: 'Cloud-Init password', sshkeys: 'SSH public keys', ciupgrade: 'Updates at the first start', citype: 'Cloud-Init format', cicustom: 'Cloud-Init files',
};

export function label(key: string, value = ''): string {
  if (NAMES[key]) return NAMES[key];
  const [, k, n] = /^([a-z]+)(\d+)$/.exec(key) ?? [];
  if (k === 'mp') return `Mount ${n}`;
  if (/media=cdrom/.test(value)) return `CD/DVD ${key}`;
  return KINDS[k] ? `${KINDS[k]} ${key}` : key;
}

/**
 * Turn "delete" into "revert" for settings that were only ever waiting. A
 * container ignores a delete of something it doesn't have yet, so the waiting
 * value would stay and be applied at the next restart.
 */
export function dropWaiting<T extends Record<string, string | number>>(p: T, list: { key: string; value?: unknown; pending?: unknown }[] | null): Record<string, string | number> {
  const { delete: del, ...rest } = p as Record<string, string | number>;
  const keys = String(del ?? '').split(',').filter(Boolean);
  const only = keys.filter((k) => (list ?? []).some((e) => e.key === k && e.value === undefined && e.pending !== undefined));
  if (!only.length) return p;
  const left = keys.filter((k) => !only.includes(k));
  return { ...rest, ...(left.length ? { delete: left.join(',') } : {}), revert: only.join(',') };
}

/** Only the parts that differ, so a changed VLAN isn't hidden in a long line. */
function differ(a: string, b: string): [string, string] {
  const [x, y] = [a, b].map((s) => parse(s).map(([k, v]) => (k ? `${k}=${v}` : v)));
  const only = (p: string[], q: string[]) => p.filter((i) => !q.includes(i)).join(' · ');
  return [only(x, y) || 'not set', only(y, x) || 'not set'];
}

export function pendingChanges(list: { key: string; value?: unknown; pending?: unknown; delete?: number }[] | null): Pending[] {
  return (list ?? []).flatMap((e): Pending[] => {
    const dev = DEVICE.test(e.key);
    const now = e.value === undefined ? '' : String(e.value);
    if (e.delete) return [{ key: e.key, label: label(e.key, now), now: now || 'not set', next: dev ? 'removed' : 'back to the default' }];
    if (e.pending === undefined || (e.value !== undefined && String(e.pending) === now)) return [];
    const next = String(e.pending);
    const [a, b] = !dev ? [now || 'not set', next || 'not set'] : now ? differ(now, next) : ['not there', next];
    return [{ key: e.key, label: label(e.key, now || next), now: a, next: b }];
  }).sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));
}
