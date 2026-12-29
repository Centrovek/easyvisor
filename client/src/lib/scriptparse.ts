// Reading a community script: what it is, what it needs, and
// what it would ask. The scripts follow one pattern, so everything it takes as
// a setting (a var_* variable) can be asked in a form before it runs.

/** Something the app itself wants to know, beyond the container's own settings. */
export type Question = { v: string; label: string; help?: string; def: string; /** what the script takes when it is left empty */ hint?: string; secret: boolean; req: boolean; options?: [string, string][] };
export type Details = {
  app?: string; tags: string[]; source?: string; author?: string; updateable: boolean;
  /** Defaults of the settings, without "var_". */ vars: Record<string, string>;
  /** Defaults that differ by system, for scripts that offer more than one. */ systems: Record<string, Record<string, string>>;
  questions: Question[];
  /** A container script taken out of the project: it still updates old containers, but makes no new ones. */ retired: boolean;
  /** Whether its shared code can be tied to one version too. */ pinnable: boolean;
};

const DEFAULT = /^[ \t]*(?:export )?var_([a-z0-9_]+)="\$\{var_\1:-([^}"$]*)\}"/gm;
/** Asked by the form itself, or never shown. */
const OWN = new Set(['tags', 'cpu', 'ram', 'disk', 'os', 'version', 'arm64', 'unprivileged', 'gpu', 'tun', 'fuse', 'nesting', 'keyctl', 'mknod', 'install', 'appversion', 'ctid', 'count', 'testurl', 'external_installer']);

const defaults = (text: string) => Object.fromEntries([...text.matchAll(DEFAULT)].map((m) => [m[1], m[2]]));

const ABBR: Record<string, string> = { url: 'URL', api: 'API', smtp: 'SMTP', imap: 'IMAP', llm: 'LLM', ip: 'IP', pass: 'password', le: "Let's Encrypt", ui: 'UI', db: 'database', id: 'ID', tz: 'time zone', ssl: 'SSL', gpu: 'GPU', fah: 'Folding@home', ml: 'machine learning' };
/** "jitsi_admin_pass" for Jitsi-Meet → "Admin password". */
export function wordsOf(v: string, slug = ''): string {
  const own = slug.split('-');
  const w = v.split('_');
  while (w.length > 1 && own.includes(w[0])) w.shift();
  const s = w.map((x) => ABBR[x] ?? x).join(' ');
  return s[0].toUpperCase() + s.slice(1);
}

const isSecret = (v: string) => /(^|_)(pass|passwd|password|secret|token|key|apikey)(_|$)/.test(v);

/** Without shell variables, colours and the "<y/N>" at the end. */
const plain = (s: string) => s.replace(/\$\{?(TAB\d?|[A-Z]{2,4}|INFO|CM|CL)(?![A-Z_])\}?/g, '').replace(/\\[nt]/g, ' ').trim();

/** Questions the scripts put in too few words, or in shell shorthand. */
const PLAIN: Record<string, Pick<Question, 'label' | 'help' | 'options'>> = {
  docker_socket: { label: 'Let programs control Docker over the network', help: 'Over its TCP socket, port 2375, which has no password. Whoever reaches it is root in the container',
    options: [['', 'no (recommended)'], ['l', 'only programs inside the container'], ['a', 'everyone who can reach the container']] },
  docker_compose: { label: 'Add Docker Compose', help: 'Only asked on Alpine. On other systems it is always included', options: [['', 'as the script decides (no)'], ['y', 'yes'], ['n', 'no']] },
  docker_lxcfs: { label: "Show the container's own memory limit to apps in Docker", help: "Otherwise they see the memory of the whole node, may use too much and get stopped", options: [['', 'no'], ['yes', 'yes']] },
  netbird_auth: { label: 'Connect to NetBird', options: [['', 'with a setup key'], ['3', 'later, by hand'], ['2', 'by signing in from a browser (only in a shell, and not when self-hosted)']] },
  fileflows_mode: { label: 'Part of FileFlows to install', options: [['', 'the server'], ['a', 'an agent for a server you already have']] },
};

/** A list to choose from, written in the question or above it: "[1]-None  [2]-NVIDIA", "1) CPU only", "[n = No, l = Local]", "(15/16/17)". */
function choices(label: string, menu: string[], hint?: string): { label: string; options: [string, string][] } | null {
  const by = label.match(/\(default:? *([\w.]+)\)/i)?.[1] ?? label.match(/default=([\w.]+)/i)?.[1] ?? hint;
  const list = (l: [string, string][], rest: string) => {
    const first = l.find(([k, t]) => k === by || /\(default\b/i.test(t));
    const text = (t: string) => t.replace(/\s*\(default(?:, *)?([^)]*)\)/i, (_, x) => (x ? ` (${x})` : '')).replace(/\s*\([^)]*\$[^)]*\)/, '').replace(/\*\*NEW\*\*\s*/i, '').trim();
    const o = l.map(([k, t]): [string, string] => [k, text(t)]);
    return { label: rest.replace(/\s*\(default:?[^)]*\)/i, '').replace(/\s*<[\w/]+>\s*$/, '').replace(/\s+\?/, '?').replace(/\s*:\s*$/, '').trim(),
      options: [['', first ? `as the script decides (${text(first[1]).replace(/ (?:\(|- ).*$/, '')})` : 'as the script decides'] as [string, string], ...o] };
  };
  const pairs = label.match(/\[(\w+ *= *[^,\]]+(?:, *\w+ *= *[^,\]]+)+)\]/);
  if (pairs) return list(pairs[1].split(',').map((x) => x.split('=').map((y) => y.trim()) as [string, string]).filter(([k]) => k !== 'default'), label.replace(pairs[0], ''));
  const marked = (t: string) => [...t.matchAll(/\[(\w)\][ -]*(.+?)(?=\s*\[\w\]|\s*\(default:|$)/g)].map((m): [string, string] => [m[1], m[2]]);
  const here = marked(label);
  if (here.length > 1) return list(here, label.slice(0, label.indexOf('[')));
  const above = menu.flatMap(marked);
  if (above.length > 1) return list(above, label);
  const lines = menu.map((t) => t.match(/^(\d)\) *(.+)$/)).filter((m) => m !== null).map((m): [string, string] => [m[1], m[2]]);
  if (lines.length > 1) return list(lines, label);
  const versions = label.match(/\s*\((\d[\d.]*(?:(?:\/|, *| or )\d[\d.]*)+)\)/);
  if (versions) return list(versions[1].split(/\/|, *| or /).map((x): [string, string] => [x, x]), label.replace(versions[0], ''));
  return null;
}

/** The questions in the half that runs inside the container: `x="${var_name:-}"`, then `|| read -p "Question" x`. */
function asked(install: string, slug: string): Question[] {
  const lines = install.split('\n');
  const out: Question[] = [];
  const names = new Map<string, string>(); // shell variable → setting
  lines.forEach((l, i) => {
    const a = l.match(/^\s*([A-Za-z_]\w*)="\$\{var_([a-z0-9_]+):-\}"/);
    if (a) names.set(a[1], a[2]);
    const r = l.match(/\bread -(?:r )?-?r?p "([^"]+)" ([A-Za-z_]\w*)/);
    if (!r) return;
    const v = names.get(r[2]) ?? (/^var_([a-z0-9_]+)$/.exec(r[2])?.[1]);
    if (!v || out.some((q) => q.v === v)) return;
    let label = plain(r[1]);
    const yn = label.match(/\s*[[(<]?\s*\b(y)(?:es)?\s*\/\s*(n)o?\s*[\])>]?\s*:?\s*$/i);
    if (yn) label = label.slice(0, yn.index);
    label = label.replace(/\s*[:>]\s*$/, '').trim();
    const hint = label.match(/\s*\[([^\]=]*)\]$/); // "[17]": what it takes by itself
    if (hint) label = label.slice(0, hint.index);
    // a list to choose from is printed just above the question
    const menu: string[] = [];
    for (let j = i - 1; j >= 0 && j > i - 14; j--) {
      const t = lines[j].trim();
      if (/^(\w+="\$\{var_|EOF$|while true|attempt=|$)/.test(t)) continue;
      const e = t.match(/^echo (?:-e )?"([^"]*)"$/)?.[1] ?? (/^\[?\d\]?[).:\] -]/.test(t) ? t : undefined);
      if (e === undefined) break;
      if (plain(e)) menu.unshift(plain(e));
    }
    const pick = yn ? null : choices(label, menu, hint?.[1]);
    if (pick) label = pick.label;
    const near = lines.slice(i, i + 8).join('\n');
    const said = !label || /^(Enter (your )?choice|Choose option|Select )/i.test(label) ? wordsOf(v, slug) : label;
    out.push({ v, label: said, hint: hint && !/[${}]|^\d-\d$/.test(hint[1]) && hint[1].length < 20 ? hint[1] : undefined, help: pick ? undefined : menu.filter((m) => !/\$|^─+$|^\d\)$/.test(m)).join(' · ') || undefined, def: '', secret: !yn && isSecret(v),
      // indented: it only comes up after another answer
      req: !/^\s/.test(l) && new RegExp(`set var_${v}\\b`).test(near) && /\bexit \d/.test(near),
      options: yn ? [['', yn[1] === 'Y' ? 'as the script decides (yes)' : yn[2] === 'N' ? 'as the script decides (no)' : 'as the script decides'], ['y', 'yes'], ['n', 'no']] : pick?.options });
  });
  return out;
}

/** `install`: its second half, if there is one. */
export function parseScript(text: string, slug: string, install = ''): Details {
  const two = text.match(/if \[\[ "\$\{var_os:-\}" == "alpine" \]\]; then\n([\s\S]*?)\nelse\n([\s\S]*?)\nfi/);
  const vars = defaults(two ? text.replace(two[0], '') : text);
  const systems: Details['systems'] = {};
  const menus = new Map<string, [string, string][]>();
  for (const m of text.matchAll(/^\s*var_([a-z0-9_]+)=\$\(msg_menu "[^"]*" \\\n((?:\s*"[^"]*" "[^"]*"\s*\\?\)?\s*\n?)+)/gm))
    menus.set(m[1], [...m[2].matchAll(/"([^"]*)" "([^"]*)"/g)].map((x) => [x[1], x[2]]));
  if (two) {
    const first = menus.get('os')?.map(([x]) => x).filter((x) => x !== 'alpine')[0] ?? vars.os ?? 'debian';
    systems[first] = defaults(two[2]);
    systems.alpine = defaults(two[1]);
    vars.os = vars.os && systems[vars.os] ? vars.os : first;
    Object.assign(vars, systems[vars.os]);
  }
  const questions = new Map<string, Question>();
  for (const q of asked(install, slug)) questions.set(q.v, q);
  const own = Object.entries(defaults(text.split(/^header_info/m)[0])).filter(([k]) => !OWN.has(k));
  for (const [k, def] of own) if (!questions.has(k)) questions.set(k, { v: k, label: wordsOf(k, slug), def, hint: install.match(new RegExp(`\\$\\{var_${k}:-([^}$"]+)\\}`))?.[1], secret: isSecret(k), req: new RegExp(`\\(?set var_${k}\\)?"`).test(install), options: menus.get(k) });
  const tags = (vars.tags ?? '').split(/[;,]/).map((x) => x.trim()).filter(Boolean);
  delete vars.tags;
  return {
    app: text.match(/^APP="([^"]+)"/m)?.[1], tags,
    source: text.match(/^# Source:\s*(https?:\/\/[^\s|]+)/m)?.[1],
    author: text.match(/^# Author:\s*(.+)$/m)?.[1]?.trim(),
    updateable: /^(function )?update_script\b/m.test(text) && (!!two || !/can only be updated via the user interface/.test(text)),
    vars, systems, questions: [...questions.values()].map((q) => ({ ...q, ...PLAIN[q.v] })), retired: !vars.cpu && !vars.ram && !two, pinnable: text.includes('COMMUNITY_SCRIPTS_CORE_URL'),
  };
}
