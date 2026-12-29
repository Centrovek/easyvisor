import { describe, expect, it } from 'vitest';
import { parseScript, wordsOf } from './scriptparse';

const head = '#!/usr/bin/env bash\nsource <(curl -fsSL "${COMMUNITY_SCRIPTS_CORE_URL:-https://x}/core/build.func")\n# Author: Ann (ann) | Co-Author: Bob\n# Source: https://app.example/ | Github: https://github.com/a/b\n\nAPP="My App"\nvar_tags="${var_tags:-a;b}"\n';
const plain = head + 'var_cpu="${var_cpu:-2}"\nvar_ram="${var_ram:-1024}"\nvar_disk="${var_disk:-4}"\nvar_os="${var_os:-debian}"\nvar_version="${var_version:-13}"\nvar_unprivileged="${var_unprivileged:-1}"\n';
const end = '\nheader_info "$APP"\nvariables\n\nfunction update_script() {\n  local x="${var_later:-no}"\n}\n';

describe('reading a community script', () => {
  it('finds what it is and its defaults', () => {
    const d = parseScript(plain + end, 'my-app');
    expect(d).toMatchObject({ app: 'My App', tags: ['a', 'b'], source: 'https://app.example/', author: 'Ann (ann) | Co-Author: Bob', updateable: true, pinnable: true, retired: false, systems: {}, questions: [] });
    expect(d.vars).toEqual({ cpu: '2', ram: '1024', disk: '4', os: 'debian', version: '13', unprivileged: '1' });
  });
  it('keeps the defaults of each system apart', () => {
    const d = parseScript(head + `var_cpu="\${var_cpu:-1}"
if [[ -z "\${var_os:-}" ]] && command -v pveversion >/dev/null 2>&1; then
  var_os=$(msg_menu "Choose the container OS" \\
    "debian" "Debian 13" \\
    "alpine" "Alpine (smaller footprint)")
fi

if [[ "\${var_os:-}" == "alpine" ]]; then
  var_ram="\${var_ram:-256}"
  var_disk="\${var_disk:-1}"
  var_version="\${var_version:-3.24}"
else
  var_ram="\${var_ram:-512}"
  var_disk="\${var_disk:-2}"
  var_version="\${var_version:-13}"
fi
` + end, 'my-app');
    expect(d.systems).toEqual({ debian: { ram: '512', disk: '2', version: '13' }, alpine: { ram: '256', disk: '1', version: '3.24' } });
    expect(d.vars).toMatchObject({ cpu: '1', os: 'debian', ram: '512' });
    expect(d.questions).toEqual([]);
  });
  it("offers the app's own settings, with their choices and defaults", () => {
    const d = parseScript(plain + `if x; then
  var_my_login=$(msg_menu "Choose the login" \\
    "v2" "The new one" \\
    "v1" "The old one")
fi
export var_my_login="\${var_my_login:-v2}"
export var_admin_pass="\${var_admin_pass:-}"
export var_admin_user="\${var_admin_user:-}"
` + end, 'my-app', 'U="${var_admin_user:-boss}"\n');
    expect(d.questions).toMatchObject([
      { v: 'my_login', label: 'Login', def: 'v2', options: [['v2', 'The new one'], ['v1', 'The old one']], secret: false },
      { v: 'admin_pass', label: 'Admin password', def: '', secret: true },
      { v: 'admin_user', label: 'Admin user', hint: 'boss' },
    ]);
  });
  it('asks what the script would ask inside the container', () => {
    const d = parseScript(plain + end, 'my-app', `prompt="\${var_my_adminer:-}"
[[ -n "$prompt" ]] || read -r -p "\${TAB3}Would you like to add Adminer? <y/N> " prompt || true

v="\${var_my_version:-}"
[[ -n "$v" ]] || read -r -p "\${TAB3}Which version (15/16/17) [17]: " v || true

url="\${var_my_url:-}"
[[ -n "$url" ]] || read -rp "\${TAB3}Enter the public URL: " url || true
[[ -n "$url" ]] || { msg_error "No URL given; set var_my_url or answer the prompt"; exit 64; }

echo "\${TAB3}Choose the GPU type:"
echo "\${TAB3}[1]-None  [2]-NVIDIA"
gpu="\${var_my_gpu_type:-}"
[[ -n "$gpu" ]] || read -rp "\${TAB3}Enter your choice [1-2]: " gpu || true

if [[ "$prompt" == y ]]; then
  t="\${var_my_token:-}"
  [[ -n "$t" ]] || read -rp "Token: " t || true
  [[ -n "$t" ]] || { msg_error "No token given; set var_my_token or answer the prompt"; exit 64; }
fi
while read -r line; do :; done
`);
    expect(d.questions.map((q) => [q.v, q.label, q.hint, q.help, q.req, q.secret, q.options?.map(([x]) => x)])).toEqual([
      ['my_adminer', 'Would you like to add Adminer?', undefined, undefined, false, false, ['', 'y', 'n']],
      ['my_version', 'Which version', '17', undefined, false, false, ['', '15', '16', '17']],
      ['my_url', 'Enter the public URL', undefined, undefined, true, false, undefined],
      ['my_gpu_type', 'GPU type', undefined, undefined, false, false, ['', '1', '2']],
      ['my_token', 'Token', undefined, undefined, false, true, undefined], // only after another answer, so not needed up front
    ]);
  });
  const ask = (install: string) => parseScript(plain + end, 'my-app', install).questions[0];
  it('turns the lists that questions carry into choices', () => {
    const one = (text: string, above = '') => { const q = ask(`${above}x="\${var_my_x:-}"\n[[ -n "$x" ]] || read -rp "\${TAB3}${text}" x || true\n`); return [q.label, q.options]; };
    expect(one('Expose it ? [n = No, l = Local only (127.0.0.1)] <n/l>: ')).toEqual(['Expose it?', [['', 'as the script decides'], ['n', 'No'], ['l', 'Local only (127.0.0.1)']]]);
    expect(one('Which agent? [1=agent (classic), 2=agent2 (modern), default=1]: ')).toEqual(['Which agent?', [['', 'as the script decides (agent)'], ['1', 'agent (classic)'], ['2', 'agent2 (modern)']]]);
    expect(one('Choose the version [1] 7.0 LTS  [2] 7.4 (default: 2): ')).toEqual(['Choose the version', [['', 'as the script decides (7.4)'], ['1', '7.0 LTS'], ['2', '7.4']]]);
    expect(one('Select type [1]: ', 'echo " 1) CPU only (default)"\necho " 2) **NEW** Intel (iGPU)"\necho ""\n\n')).toEqual(['X', [['', 'as the script decides (CPU only)'], ['1', 'CPU only'], ['2', 'Intel (iGPU)']]]);
    expect(one('Which version? (1, 2 or 3) ')).toEqual(['Which version?', [['', 'as the script decides'], ['1', '1'], ['2', '2'], ['3', '3']]]);
    expect(one('Address (e.g. http://10.0.0.10:80): ')).toEqual(['Address (e.g. http://10.0.0.10:80)', undefined]);
  });
  it("asks Docker's questions in plain words", () => {
    const d = parseScript(plain + 'export var_docker_lxcfs="${var_docker_lxcfs:-}"\n' + end, 'docker', 's="${var_docker_socket:-}"\n[[ -n "$s" ]] || read -r -p "Expose Docker TCP socket (insecure) ? [n = No, l = Local only] <n/l/a>: " s || true\n');
    expect(d.questions.map((q) => [q.v, q.label, q.options?.map(([x]) => x)])).toEqual([
      ['docker_socket', 'Let programs control Docker over the network', ['', 'l', 'a']],
      ['docker_lxcfs', "Show the container's own memory limit to apps in Docker", ['', 'yes']],
    ]);
  });
  it('knows the ones that make nothing, update nothing or are too old to fix to a version', () => {
    expect(parseScript(head + end, 'x').retired).toBe(true);
    expect(parseScript(plain, 'x').updateable).toBe(false);
    expect(parseScript(plain.replace('COMMUNITY_SCRIPTS_CORE_URL', 'OTHER') + end, 'x').pinnable).toBe(false);
  });
  it('names settings in words', () => {
    expect(wordsOf('jitsi_admin_pass', 'jitsi-meet')).toBe('Admin password');
    expect(wordsOf('llm_base_url', 'x')).toBe('LLM base URL');
  });
});
