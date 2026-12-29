// What the signed-in user may do, worked out from Proxmox's own list of their
// rights (GET /access/permissions). Pure, so it can be tested; the live copy
// is in rights.svelte.ts. Proxmox checks everything again by itself, so where
// the list leaves a doubt, these lean towards "allowed".

/** Per path, the user's privileges: 1 also holds for what is below the path, 0 only for the path itself. */
export type Perms = Record<string, Record<string, number>>;
export type Rights = { root: boolean; /** null while not known yet */ perms: Perms | null; /** every privilege this Proxmox version knows, null while not known yet */ known: Set<string> | null };

const up = (path: string) => (path === '/' ? null : path.slice(0, path.lastIndexOf('/')) || '/');

/** Whether the user has one of the privileges ('A' or 'A|B') on a path. */
export function has(r: Rights, privs: string, path: string): boolean {
  if (r.root || !r.perms) return true;
  const want = privs.split('|');
  // an older Proxmox checks something else instead of a privilege it doesn't have
  if (r.known?.size && want.some((p) => !r.known!.has(p))) return true;
  if (r.perms[path]) return want.some((p) => p in r.perms![path]);
  // not listed by itself: the nearest path above it that is listed decides
  for (let p = up(path); p; p = up(p)) if (r.perms[p]) return want.some((x) => !!r.perms![p!][x]);
  return false;
}

/** The IDs directly below a path ('/pool/') where the user has a privilege. Only knows the paths Proxmox lists. */
export const placesWith = (r: Rights, priv: string, below: string): string[] =>
  Object.keys(r.perms ?? {}).filter((p) => p.startsWith(below) && has(r, priv, p)).map((p) => p.slice(below.length)).sort();

/** Whether the user has a privilege on anything at all. */
export const anywhere = (r: Rights, priv: string) => r.root || !r.perms || (!!r.known?.size && !r.known.has(priv)) || Object.values(r.perms).some((x) => priv in x);

/** What the user can do, as [role or null, path], leaving out paths that only repeat the one above. */
export function ownRights(perms: Perms, roles: { roleid: string; privs?: string }[]): [string | null, string][] {
  const set = (l: string[]) => l.filter(Boolean).sort().join();
  const byPrivs = new Map(roles.map((x) => [set(String(x.privs ?? '').split(',')), x.roleid]));
  const inherited = (path: string): string[] => {
    for (let p = up(path); p; p = up(p)) if (perms[p]) return Object.keys(perms[p]).filter((x) => perms[p!][x]);
    return [];
  };
  // what a pool gives on its guests and storages doesn't propagate; the pool itself is in the list
  const viaPool = (path: string) => /^\/(vms|storage)\/./.test(path) && Object.values(perms[path]).every((x) => !x) && Object.keys(perms).some((p) => p.startsWith('/pool/'));
  return Object.keys(perms).sort().filter((p) => Object.keys(perms[p]).length && !viaPool(p) && set(Object.keys(perms[p])) !== set(inherited(p)))
    .map((p) => [byPrivs.get(set(Object.keys(perms[p]))) ?? null, p]);
}

const NAMES: Record<string, string> = { '/': 'the whole cluster', '/nodes': 'all nodes', '/vms': 'all guests', '/storage': 'all storage', '/pool': 'all pools', '/access': 'users and permissions', '/access/groups': 'the groups', '/access/realm': 'the realms', '/sdn': 'all networks', '/mapping': 'all mappings' };
/** A permission path in words. */
export function placeName(path: string): string {
  if (NAMES[path]) return NAMES[path];
  let m = path.match(/^\/(nodes|vms|storage|pool)\/(.+)$/);
  if (m) return `${{ nodes: 'node', vms: 'guest', storage: 'storage', pool: 'pool' }[m[1]]} ${m[2]}`;
  m = path.match(/^\/access\/(realm|groups)\/(.+)$/);
  if (m) return `${m[1] === 'realm' ? 'realm' : 'group'} ${m[2]}`;
  m = path.match(/^\/sdn\/zones\/([^/]+)(?:\/([^/]+))?/);
  if (m) return m[2] ? `network ${m[2]}` : `zone ${m[1]}`;
  return path;
}

/** The reason to show for a missing privilege. */
export const lacking = (privs: string, path: string) => `You need ${privs.split('|').join(' or ')} on ${placeName(path)}.`;
export const ROOT_ONLY = 'Only root@pam may do this.';

/** Why the user can't do it, or '' when they can. */
export const why = (r: Rights, privs: string, path: string) => (has(r, privs, path) ? '' : lacking(privs, path));

/**
 * A refusal by Proxmox in plain words, with its own text apart. null when the message isn't a refusal.
 * "403 Permission check failed (/vms/100, VM.Config.Disk|VM.Config.CPU)" names the path and what was missing.
 */
export function explain(message: string): { text: string; raw: string } | null {
  const m = message.match(/(?:\/\S*: )?(?:403 )?(Permission check failed(?: \((.*)\))?)/s);
  if (!m) return null;
  const before = message.slice(0, m.index), d = (m[2] ?? '').trim();
  const p = d.match(/^(\/[^,\s]*),\s*([\w.|, ]+)$/);
  let text: string;
  if (/root@pam/.test(d)) text = ROOT_ONLY;
  else if (!p) text = 'You may not do this.';
  else {
    const path = p[1], privs = p[2].split(/[|,\s]+/).filter(Boolean);
    const net = path.match(/^\/sdn\/zones\/[^/]+\/([^/]+)/)?.[1];
    if (net && privs.includes('SDN.Use')) text = `You need the right to use ${net} (SDN.Use).`;
    else if (/^\/vms\//.test(path) && privs.filter((x) => x.startsWith('VM.Config.')).length > 2) text = 'You may not change the settings of this guest.';
    else text = lacking(privs.join('|'), path);
  }
  return { text: before + text, raw: m[1].trim() };
}

/** What went wrong, for showing on the page: a refusal in plain words, anything else as it is. */
export const plain = (e: unknown): string => { const m = e instanceof Error ? e.message : String(e); return explain(m)?.text ?? m; };
