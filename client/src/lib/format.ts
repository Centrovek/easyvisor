// Small display helpers shared by every page.
import { said } from './lang';
import { language, locale } from './langpick';

/** For the start of a sentence. */
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** A label inside a sentence. German keeps the capitals of its nouns. */
export const inText = (label: string) => (language === 'de' ? label : label.toLowerCase());

const styles = new Map<string, Intl.NumberFormat>();
/** A number with at most `most` decimals (and at least `least`), and the decimal sign of the page's language. */
export function decimal(n: number, most = 1, least = 0, lang: string | string[] = locale.length ? locale : 'en'): string {
  const k = `${lang}/${most}/${least}`;
  let f = styles.get(k);
  if (!f) styles.set(k, (f = new Intl.NumberFormat(lang, { maximumFractionDigits: most, minimumFractionDigits: least, useGrouping: false })));
  return f.format(n);
}

/** Bytes as a short size: 1.2 GB, 640 MB. */
export function size(b: number | null | undefined): string {
  if (b == null || Number.isNaN(b)) return '—';
  if (b === 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  let v = b;
  while (v >= 1000 && i < u.length - 1) {
    v /= 1000;
    i++;
  }
  return (v < 10 ? decimal(v, 1, 1) : Math.round(v)) + ' ' + u[i];
}

/** Seconds of uptime as 19 d, 4 h, 12 min. */
export function duration(s: number | null | undefined): string {
  const v = s ?? 0;
  if (v >= 86400) return said('{0} d').replace('{0}', String(Math.floor(v / 86400)));
  if (v >= 3600) return said('{0} h').replace('{0}', String(Math.floor(v / 3600)));
  return Math.floor(v / 60) + ' min';
}

/** A Unix time as "5 min ago", "3 h ago", "2 d ago". */
export function ago(t: number, now = Date.now() / 1000): string {
  const s = now - t;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' d ago';
}

/** A fraction 0..1 as a whole percentage. */
export const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

/** Proxmox task types in plain words. */
export const TASK_NAMES: Record<string, string> = {
  vzdump: 'Backup', 'pbs-download': 'Download from backup', qmstart: 'Start VM', qmstop: 'Stop VM', qmshutdown: 'Shut down VM', qmreboot: 'Restart VM',
  qmreset: 'Reset VM', qmpause: 'Pause VM', qmsuspend: 'Hibernate VM', qmresume: 'Resume VM',
  ctunlock: 'Unlock container', ctfsck: 'Check container filesystem', csinstall: 'Install community script', csupdate: 'Update with community script', pull_file: 'Copy a file from a container', push_file: 'Copy a file to a container', vzstart: 'Start container', vzstop: 'Stop container', vzshutdown: 'Shut down container', vzreboot: 'Restart container',
  qmrollback: 'Roll back VM', vzrollback: 'Roll back container', qmmove: 'Move disk', move_volume: 'Move volume',
  qmigrate: 'Migrate VM', vzmigrate: 'Migrate container', aptupdate: 'Update package list', evjoin: 'Let a node join again', evsettings: 'Put settings back', evupdate: 'Update a rebuilt node', evupgrade: 'Install updates', vncproxy: 'Console',
  cephdestroyosd: 'Remove OSD', cephcreatemon: 'Add monitor', cephdestroymon: 'Remove monitor', cephcreatemgr: 'Add manager', cephdestroymgr: 'Remove manager',
  cephcreatemds: 'Add metadata server', cephdestroymds: 'Remove metadata server', cephcreatepool: 'Add pool', cephsetpool: 'Change pool', cephdestroypool: 'Remove pool', cephfscreate: 'Add file system', cephfsdestroy: 'Remove file system', cephsetflags: 'Change Ceph settings',
  vncshell: 'Shell', termproxy: 'Shell', qmsnapshot: 'Snapshot', vzsnapshot: 'Snapshot', qmdelsnapshot: 'Delete snapshot',
  vzdelsnapshot: 'Delete snapshot', qmcreate: 'Create VM', vzcreate: 'Create container', qmdestroy: 'Destroy VM',
  vzdestroy: 'Destroy container', imgcopy: 'Copy file', download: 'Download', ociregistrypull: 'Pull OCI image', srvreload: 'Reload service',
  srvrestart: 'Restart service', startall: 'Start all guests', stopall: 'Stop all guests', hamigrate: 'HA migrate',
  qmrestore: 'Restore VM', vzrestore: 'Restore container', imgdel: 'Delete file',
  dircreate: 'Set up folder storage', lvmcreate: 'Create volume group', lvmthincreate: 'Create thin pool', zfscreate: 'Create ZFS pool',
  dirremove: 'Remove folder storage', lvmremove: 'Remove volume group', lvmthinremove: 'Remove thin pool', zfsremove: 'Remove ZFS pool', diskinit: 'Initialize disk', wipedisk: 'Wipe disk',
  hastart: 'HA start', hastop: 'HA stop', cephcreateosd: 'Create OSD', reloadnetworkall: 'Apply network changes',
  qmclone: 'Clone VM', vzclone: 'Clone container', qmtemplate: 'Turn VM into template', vztemplate: 'Turn container into template',
};

export const taskName = (type: string) => TASK_NAMES[type] ?? type;

/** Routine tasks that don't need anyone's attention (consoles, package list refresh). */
export const ROUTINE = new Set(['aptupdate', 'vncproxy', 'vncshell', 'termproxy', 'spiceproxy']);

/** Shells and consoles. Proxmox can mark one as failed just because it was closed, and a real failure shows in the
 *  console itself, so their result isn't a problem to report. They still show in the task lists. */
export const CONSOLES = new Set(['vncproxy', 'vncshell', 'termproxy', 'spiceproxy']);
