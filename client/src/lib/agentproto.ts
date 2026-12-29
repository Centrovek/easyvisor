// The Easyvisor agent's side of the conversation (agent/easyvisor-agent)
// and Proxmox's console connection under it. No API calls and
// no state here, so it can be tested. lib/agent.svelte.ts does the talking.
import source from '../../../agent/easyvisor-agent?raw';

/** The agent this version of Easyvisor brings along. */
export const AGENT_SOURCE = source;
export const AGENT_VERSION = /\$VERSION = '([\d.]+)'/.exec(source)![1];
export const AGENT_DIR = '/opt/easyvisor';
export const AGENT_PATH = `${AGENT_DIR}/easyvisor-agent`;

export type Hello = { version: string; node: string; user: string; actions: string[]; idle: number };
export type Reply = { id?: number; ok?: boolean; result?: any; error?: string; end?: boolean; hello?: Hello; bye?: string };
/** What the shell says before the agent runs: the installed version, 'none', or 'broken', and why an install failed. */
export type Note = { boot: string } | { install: string } | { msg: Reply };

const enc = new TextEncoder();
const b64 = (s: string) => { let o = ''; for (const c of enc.encode(s)) o += String.fromCharCode(c); return btoa(o); };
const unb64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

/** Proxmox's console connection takes "0:<bytes>:<text>" for typing. Long text goes in pieces. ASCII only. */
export function typed(text: string, piece = 1000): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += piece) { const p = text.slice(i, i + piece); out.push(`0:${p.length}:${p}`); }
  return out;
}

/** A message to the agent, as the line it reads. */
export const agentLine = (msg: object) => b64(JSON.stringify(msg)) + '\n';
/** A script for the waiting shell (see bootLine), as the line it reads. */
export const scriptLine = (script: string) => b64(script) + '\n';

/**
 * Typed at the shell's prompt. Replaces the shell with one that reports which
 * agent is installed and then waits for one line: a script, in base64. The
 * marker is written as \036, so the shell's echo of this line isn't mistaken for it.
 */
export const bootLine = ` exec sh -c 'stty raw -echo; a=${AGENT_PATH}; v=none; [ -e $a ] && v=$($a version </dev/null 2>/dev/null || echo broken); printf "\\036EV:boot %s\\n" "$v"; IFS= read -r l; eval "$(printf %s "$l" | base64 -d)"'\r`;

export const runScript = `exec ${AGENT_PATH} run`;

/** Put the agent in its folder, then run it. Everyone may run it, but only root may change it, because root runs it too. */
export function installScript(src: string, sha256: string): string {
  return `umask 022; d=${AGENT_DIR}; a=${AGENT_PATH}
no() { rm -f "$t"; printf '\\036EV:install %s\\n' "$1"; exit 1; }
[ "$(id -u)" = 0 ] || no root
mkdir -p $d || no write
[ -n "$(find $d -maxdepth 0 -type d -user 0 ! -perm /022)" ] || no folder
t=$(mktemp $d/.agent.XXXXXX) || no write
printf %s ${b64(src)} | base64 -d > $t || no write
[ "$(sha256sum < $t | cut -d' ' -f1)" = ${sha256} ] || no damaged
chmod 755 $t && mv -f $t $a || no write
exec $a run
`;
}

export const INSTALL_ERRORS: Record<string, string> = {
  root: "The shell on the node isn't root's, so it can't put the agent there.",
  write: `The node couldn't write to ${AGENT_DIR}. Its disk may be full or read-only.`,
  folder: `${AGENT_DIR} belongs to someone other than root, or others can change what is in it. Root would run whatever they put there, so nothing was installed.`,
  damaged: 'The copy that arrived on the node was damaged, so it was removed. Try again.',
};

/** Is `a` an older version than `b`? */
export function older(a: string, b: string): boolean {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
  return false;
}

/** What to do about the agent found on the node. `least`: the oldest version that will do. */
export const agentNeed = (boot: string, least = AGENT_VERSION): 'run' | 'install' | 'update' =>
  boot === 'none' ? 'install' : !/^\d+(\.\d+)+$/.test(boot) || older(boot, least) ? 'update' : 'run';

/** Reads what the console sends: the agent's lines, and whether the shell is ready or asks for a login. */
export class Reader {
  private buf = '';
  /** Printed by the shell, without the terminal's control codes. The last part only. */
  text = '';

  push(chunk: string): Note[] {
    this.buf += chunk;
    const out: Note[] = [];
    for (;;) {
      const at = this.buf.indexOf('\x1eEV:');
      if (at < 0) {
        // Keep a marker that has only partly arrived.
        const keep = /\x1e(E(V)?)?$/.exec(this.buf)?.[0].length ?? 0;
        this.print(this.buf.slice(0, this.buf.length - keep));
        this.buf = keep ? this.buf.slice(-keep) : '';
        return out;
      }
      const end = this.buf.indexOf('\n', at);
      if (end < 0) return out;
      this.print(this.buf.slice(0, at));
      const line = this.buf.slice(at + 4, end).trim();
      this.buf = this.buf.slice(end + 1);
      const [word, rest] = line.split(' ');
      if (word === 'boot') out.push({ boot: rest || 'broken' });
      else if (word === 'install') out.push({ install: rest ?? '' });
      else try { out.push({ msg: JSON.parse(unb64(line)) }); } catch { /* not ours */ }
    }
  }

  private print(s: string) {
    // eslint-disable-next-line no-control-regex
    this.text = (this.text + s).replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b[=>]/g, '').slice(-400);
  }

  get asksLogin(): boolean { return /login:\s*$/i.test(this.text); }
  get atPrompt(): boolean { return /[#$%>❯]\s*$/.test(this.text); }
}
