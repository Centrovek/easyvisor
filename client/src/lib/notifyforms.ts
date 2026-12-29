// Add and edit notification destinations and the rules that send to them.
import { opt, write, type Params } from './api';
import { openForm, ident, list, withSaved, type Field, type Opt, type Vals } from './form.svelte';
import { num, act } from './editors';
import { on, once } from './optionforms';
import { base64 } from './certs';
import { ask } from './confirm.svelte';
import { notifyChanges, fromB64, pairLines, linePairs, pairCheck, pairNames, readFields, buildFields, fieldCheck, EVENTS, SEVERITY } from './notify';

const B = '/cluster/notifications';
const enc = encodeURIComponent;
const words = (x: string) => x.split(/[,;\s]+/).filter(Boolean);
const arr = (x: unknown) => ([] as unknown[]).concat((x as any) ?? []).map(String);
const TYPES: Opt[] = [['smtp', 'Email (SMTP server)'], ['sendmail', "Email (the node's own mail system)"], ['gotify', 'Gotify'], ['webhook', 'Webhook']];

function targetFields(is: (v: Vals, ...t: string[]) => boolean, o?: any): Field[] {
  const s = (k: string) => String(o?.[k] ?? '');
  const mail = (v: Vals) => is(v, 'smtp', 'sendmail'), hook = (v: Vals) => is(v, 'webhook');
  const users = once(async (): Promise<Opt[]> => {
    const l = ((await opt<any[]>('/access/users')) ?? []).map((u): Opt => [u.userid, `${u.userid}${u.email ? ` (${u.email})` : ' (no email set)'}`]);
    return [...l, ...arr(o?.['mailto-user']).filter((x) => !l.some(([y]) => y === x)).map((x): Opt => [x, x])];
  });
  return [
    { k: 'server', label: 'Server', req: true, show: (v) => is(v, 'smtp', 'gotify'), def: s('server'), help: 'Gotify: https://gotify.example · SMTP: mail.example.com' },
    { k: 'token', label: 'App token', type: 'password', req: !o, show: (v) => is(v, 'gotify'), help: o ? 'Empty: keep the stored one' : undefined },
    { k: 'mode', label: 'Encryption', type: 'select', show: (v) => is(v, 'smtp'), def: s('mode') || 'tls', options: [['tls', 'TLS'], ['starttls', 'STARTTLS'], ['insecure', 'none']] },
    { k: 'port', label: 'Port', show: (v) => is(v, 'smtp'), def: s('port'), placeholder: 'the usual one', check: num(1, 65535), help: 'TLS 465, STARTTLS 587, none 25' },
    { k: 'username', label: 'User', show: (v) => is(v, 'smtp'), def: s('username') },
    { k: 'password', label: 'Password', type: 'password', show: (v) => is(v, 'smtp'), help: o ? 'Empty: keep the stored one' : undefined },
    { k: 'from', label: 'From address', req: is({}, 'smtp') || !o, show: (v) => is(v, 'smtp'), def: s('from-address') },
    { k: 'from2', label: 'From address', show: (v) => is(v, 'sendmail'), def: s('from-address'), placeholder: 'the one in Cluster options' },
    { k: 'mailto', label: 'Send to', show: mail, wide: true, def: arr(o?.mailto).join(', '), placeholder: 'me@example.com', help: 'Several with commas', check: (x) => (words(x).every((y) => /^[^@]+@[^@]+$/.test(y)) ? undefined : 'Email addresses, separated by commas.') },
    { k: 'mailuser', label: 'Send to the email address of', type: 'multi', show: mail, def: arr(o?.['mailto-user']).join(','), options: users },
    { k: 'author', label: 'Sender name', show: mail, def: s('author'), placeholder: 'Proxmox VE', more: true },
    { k: 'method', label: 'Method', type: 'select', show: hook, def: s('method') || 'post', options: [['post', 'POST'], ['put', 'PUT'], ['get', 'GET']] },
    { k: 'url', label: 'URL', req: true, show: hook, wide: true, def: s('url') },
    { k: 'header', label: 'Headers', type: 'textarea', show: hook, def: pairLines(o?.header), placeholder: 'Content-Type: application/json', check: pairCheck(null) },
    { k: 'body', label: 'Body', type: 'textarea', show: (v) => hook(v) && v.method !== 'get', def: fromB64(o?.body), placeholder: '{"text": "{{ escape message }}"}', help: 'Can use {{ title }}, {{ message }}, {{ severity }}, {{ timestamp }} and {{ secrets.name }}' },
    { k: 'secret', label: 'Secrets', type: 'textarea', show: hook, def: pairLines(o?.secret), placeholder: 'token: …', check: pairCheck(pairNames(o?.secret)), help: o ? 'One per line, like name: value. A stored value is never shown; leave it empty to keep it.' : 'One per line, like name: value. Never shown again after saving.' },
    { k: 'comment', label: 'Note', wide: true, def: s('comment') },
    { k: 'on', label: 'In use', type: 'check', def: o ? on(!+(o.disable ?? 0)) : '1' },
  ];
}

function targetWant(type: string, v: Vals): Record<string, string | string[] | undefined> {
  const common = { comment: v.comment, disable: v.on ? '0' : '1' };
  const mail = { mailto: words(v.mailto ?? ''), 'mailto-user': list(v.mailuser), author: v.author };
  if (type === 'gotify') return { server: v.server.trim(), token: v.token || undefined, ...common };
  if (type === 'sendmail') return { ...mail, 'from-address': v.from2, ...common };
  if (type === 'smtp') return { server: v.server.trim(), port: v.port, mode: v.mode, username: v.username, password: v.password || (v.username ? undefined : ''), 'from-address': v.from, ...mail, ...common };
  return { url: v.url.trim(), method: v.method, header: linePairs(v.header ?? ''), body: v.method === 'get' ? '' : base64(v.body ?? ''), secret: linePairs(v.secret ?? ''), ...common };
}
const targetDefaults = { disable: '0', mode: 'tls' };
const someone = (type: string, v: Vals) => { if ((type === 'smtp' || type === 'sendmail') && !words(v.mailto ?? '').length && !list(v.mailuser).length) throw new Error('Fill in who gets the email.'); };

export const addDestination = () => openForm({
  title: 'Add a notification destination',
  fields: [{ k: 'type', label: 'Type', type: 'select', options: TYPES }, { k: 'name', label: 'Name', req: true, check: ident }, ...targetFields((v, ...t) => t.includes(v.type))],
  submit: async (v) => {
    someone(v.type, v);
    await write('POST', `${B}/endpoints/${v.type}`, { name: v.name, ...notifyChanges({}, targetWant(v.type, v), targetDefaults) });
  },
});
export async function editDestination(t: any) {
  const path = `${B}/endpoints/${t.type}/${enc(t.name)}`;
  const o = await opt<any>(path);
  if (!o) { ask({ level: 'block', title: `Couldn't read ${t.name}`, body: 'It may be gone, or you may not be allowed to see it.' }); return; }
  openForm({
    title: `Edit ${t.name}`, ok: 'Save', fields: targetFields((_, ...x) => x.includes(t.type), o),
    submit: async (v) => {
      someone(t.type, v);
      const want = targetWant(t.type, v);
      // a kept secret has no value on either side, so an unchanged list sends nothing
      const p = notifyChanges(o, want, targetDefaults);
      if (Object.keys(p).length) await write('PUT', path, p);
    },
  });
}

// ---- rules ------------------------------------------------------------------------

const targets = async (): Promise<Opt[]> => ((await opt<any[]>(`${B}/targets`)) ?? []).map((t) => [t.name, t.name]);
function ruleFields(o?: any): Field[] {
  const f = readFields(o?.['match-field']), sent = arr(o?.target), sev = arr(o?.['match-severity']);
  const own = !!o?.expression, usual = () => !own;
  const events = once(async (): Promise<Opt[]> => {
    const l = ((await opt<any[]>(`${B}/matcher-field-values`)) ?? []).filter((x) => x.field === 'type').map((x): Opt => [x.value, EVENTS[x.value] ?? x.comment ?? x.value]);
    return withSaved(l.length ? l : ['vzdump', 'fencing', 'replication', 'package-updates', 'system-mail'].map((x): Opt => [x, EVENTS[x]]), f.events);
  });
  return [
    { k: 'target', label: 'Send to', type: 'multi', def: sent.join(','), options: once(async () => withSaved(await targets(), sent)) },
    { k: 'events', label: 'About', type: 'multi', show: usual, def: f.events.join(','), options: events, help: 'None ticked: everything' },
    { k: 'severity', label: 'Only with this severity', type: 'multi', show: usual, def: sev.flatMap((x) => x.split(',')).join(','), options: SEVERITY, help: 'None ticked: any' },
    { k: 'calendar', label: 'Only during', show: usual, def: arr(o?.['match-calendar']).join('; '), placeholder: 'mon..fri 8-17', help: 'Several with semicolons', more: true },
    { k: 'mode', label: 'Must match', type: 'select', show: usual, def: o?.mode ?? 'all', options: [['all', 'every condition'], ['any', 'any condition']], more: true },
    { k: 'invert', label: 'Turn around: send when it does not match', type: 'check', show: usual, def: on(+(o?.['invert-match'] ?? 0)), more: true },
    { k: 'other', label: 'Other conditions', type: 'textarea', show: usual, def: f.other.join('\n'), placeholder: 'exact:hostname=pve1', check: fieldCheck, help: 'One per line', more: true },
    { k: 'expression', label: 'Expression', type: 'textarea', show: () => own, def: o?.expression ?? '', req: own },
    { k: 'comment', label: 'Note', wide: true, def: o?.comment ?? '' },
    { k: 'on', label: 'In use', type: 'check', def: o ? on(!+(o.disable ?? 0)) : '1' },
  ];
}
function ruleWant(v: Vals, o?: any): Record<string, string | string[] | undefined> {
  const common = { target: list(v.target), comment: v.comment, disable: v.on ? '0' : '1' };
  if (o?.expression) return { expression: v.expression, ...common };
  const old = arr(o?.['match-severity']), sev = list(v.severity);
  const sameSev = [...new Set(old.flatMap((x) => x.split(',')))].sort().join() === [...sev].sort().join();
  return { ...common, 'match-field': buildFields(list(v.events), v.other ?? ''), 'match-severity': sameSev ? undefined : sev.length ? [sev.join(',')] : [], 'match-calendar': (v.calendar ?? '').split(';').map((x) => x.trim()).filter(Boolean), mode: v.mode, 'invert-match': v.invert ? '1' : '0' };
}
const ruleDefaults = { disable: '0', mode: 'all', 'invert-match': '0' };

export const addNotifyRule = () => openForm({
  title: 'Add a notification rule', fields: [{ k: 'name', label: 'Name', req: true, check: ident }, ...ruleFields()],
  submit: async (v) => { await write('POST', `${B}/matchers`, { name: v.name, ...notifyChanges({}, ruleWant(v), ruleDefaults) } as Params); },
});
export async function editNotifyRule(m: any) {
  const path = `${B}/matchers/${enc(m.name)}`;
  const o = { ...m, ...(await opt<any>(path)) };
  openForm({
    title: `Edit ${m.name}`, ok: 'Save', fields: ruleFields(o),
    submit: async (v) => { const p = notifyChanges(o, ruleWant(v, o), ruleDefaults); if (Object.keys(p).length) await write('PUT', path, p); },
  });
}
/** Built-in ones that were changed: deleting the change brings the original back. */
export const resetBuiltin = (path: string, name: string) => act(`Put ${name} back to how Proxmox ships it?`, () => write('DELETE', B + path));
