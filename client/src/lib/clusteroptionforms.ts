// The Edit forms of the Cluster options page, one per card, and tag colors.
import { write } from './api';
import { base64 } from './certs';
import { openForm, type Field, type Opt, type Vals } from './form.svelte';
import { keep, on } from './optionforms';
import { ipCheck } from './devices';
import { num } from './editors';
import { fromB64 } from './notify';
import { daysToSec, kibToMib, mibToKib, optionChanges, secToDays, tokenPolicy, parts, readColors, readable, tagList, withColor, withParts } from './clusteroptions';

export const LANGS: Opt[] = [['', 'the browser\'s'], ['ar', 'Arabic'], ['eu', 'Basque'], ['ca', 'Catalan'], ['zh_CN', 'Chinese (simplified)'], ['zh_TW', 'Chinese (traditional)'], ['hr', 'Croatian'], ['da', 'Danish'], ['nl', 'Dutch'], ['en', 'English'], ['fr', 'French'], ['ka', 'Georgian'], ['de', 'German'], ['he', 'Hebrew'], ['it', 'Italian'], ['ja', 'Japanese'], ['kr', 'Korean'], ['nb', 'Norwegian (Bokmål)'], ['nn', 'Norwegian (Nynorsk)'], ['fa', 'Persian'], ['pl', 'Polish'], ['pt_BR', 'Portuguese (Brazil)'], ['ru', 'Russian'], ['sl', 'Slovenian'], ['es', 'Spanish'], ['sv', 'Swedish'], ['tr', 'Turkish'], ['ukr', 'Ukrainian']];
export const KEYS: Opt[] = [['', 'English (US)'], ['da', 'Danish'], ['nl', 'Dutch'], ['en-gb', 'English (UK)'], ['en-us', 'English (US), set explicitly'], ['fi', 'Finnish'], ['fr', 'French'], ['fr-be', 'French (Belgium)'], ['fr-ca', 'French (Canada)'], ['fr-ch', 'French (Swiss)'], ['de', 'German'], ['de-ch', 'German (Swiss)'], ['hu', 'Hungarian'], ['is', 'Icelandic'], ['it', 'Italian'], ['ja', 'Japanese'], ['lt', 'Lithuanian'], ['mk', 'Macedonian'], ['no', 'Norwegian'], ['pl', 'Polish'], ['pt', 'Portuguese'], ['pt-br', 'Portuguese (Brazil)'], ['sl', 'Slovenian'], ['es', 'Spanish'], ['sv', 'Swedish'], ['tr', 'Turkish']];
export const CONSOLES: Opt[] = [['', 'chosen by Proxmox'], ['xtermjs', 'xterm.js'], ['html5', 'noVNC'], ['vv', 'SPICE (virt-viewer)']];
export const nameOf = (l: Opt[], k: string) => l.find(([x]) => x === k)?.[1] ?? k;

const PATH = '/cluster/options';
const MAIN = { migration: 'type', replication: 'type' };
const edit = (title: string, o: any, fields: Field[], want: (v: Vals) => Record<string, string | undefined>, intro = 'Empty means the default.') => openForm({
  title, ok: 'Save', intro, fields,
  submit: async (v) => { const p = optionChanges(o, want(v), MAIN); if (Object.keys(p).length) await write('PUT', PATH, p); },
});
const net = (x: string) => (ipCheck.ip(x) && ipCheck.ip6(x) ? 'A network, like 10.0.0.0/24.' : undefined);

export const editGeneral = (o: any) => edit('General options', o, [
  { k: 'keyboard', label: 'Console keyboard', type: 'select', def: o.keyboard ?? '', options: keep(KEYS, o.keyboard ?? '') },
  { k: 'console', label: 'Console viewer', type: 'select', def: o.console ?? '', options: keep(CONSOLES, o.console ?? '') },
  { k: 'language', label: 'Language, for people who haven\'t chosen one', type: 'select', def: o.language ?? '', options: keep(LANGS, o.language ?? '') },
  { k: 'email_from', label: 'Email from', def: o.email_from ?? '', placeholder: 'root@$hostname' },
  { k: 'consent', label: 'Login message', type: 'textarea', def: fromB64(o['consent-text']), help: 'Shown before anyone signs in to the standard page' },
], (v) => ({ keyboard: v.keyboard, console: v.console, language: v.language, email_from: v.email_from, 'consent-text': v.consent ? base64(v.consent) : '' }));

export function editNetwork(o: any) {
  const bw = parts(o.bwlimit);
  const speed = (k: string, label: string): Field => ({ k: 'bw_' + k, label, unit: 'MiB/s', def: kibToMib(bw[k]), placeholder: 'none', check: (x) => (/^\d+(\.\d+)?$/.test(x) ? undefined : 'A number.') });
  const KINDS = ['default', 'migration', 'move', 'clone', 'restore'];
  edit('Network and speed limits', o, [
    { k: 'http_proxy', label: 'HTTP proxy', def: o.http_proxy ?? '', placeholder: 'http://proxy:3128', wide: true, check: (x) => (/^https?:\/\/.+/.test(x) ? undefined : 'Starts with http://.') },
    { k: 'mac_prefix', label: 'MAC address prefix', def: o.mac_prefix ?? '', placeholder: 'BC:24:11', check: (x) => (/^[0-9a-f][02468ace](:[0-9a-f]{2}){2}(:[0-9a-f]{0,2})?$/i.test(x) ? undefined : 'Like BC:24:11, with an even second digit.') },
    speed('default', 'Speed limit'), speed('migration', 'For migrations'), speed('move', 'For moving disks'), speed('clone', 'For clones'), speed('restore', 'For restores'),
  ], (v) => ({ http_proxy: v.http_proxy, mac_prefix: v.mac_prefix, bwlimit: withParts(o.bwlimit, Object.fromEntries(KINDS.map((k) => [k, v['bw_' + k] === kibToMib(bw[k]) ? undefined : mibToKib(v['bw_' + k])]))) }), 'Empty means the default. A limit for one kind of copy counts instead of the general one.');
}

export function editMigration(o: any) {
  const mig = parts(o.migration, 'type'), rep = parts(o.replication, 'type'), ha = parts(o.ha), crs = parts(o.crs);
  const secure: Opt[] = [['', 'encrypted (default)'], ['secure', 'encrypted, set explicitly'], ['insecure', 'not encrypted (faster, trusted network only)']];
  const auto = (v: Vals) => !!v.auto && v.crs !== '' && v.crs !== 'basic';
  edit('Migration and HA', o, [
    { k: 'mig_net', label: 'Migration network', def: mig.network ?? '', placeholder: 'e.g. 10.0.0.0/24', check: net },
    { k: 'mig_type', label: 'Migration traffic', type: 'select', def: mig.type ?? '', options: secure },
    { k: 'rep_net', label: 'Replication network', def: rep.network ?? '', placeholder: 'the migration network', check: net, more: true },
    { k: 'rep_type', label: 'Replication traffic', type: 'select', def: rep.type ?? '', options: secure, more: true },
    { k: 'max_workers', label: 'Guests at once in a bulk action', def: o.max_workers ? String(o.max_workers) : '', placeholder: '4', check: num(1, 64), help: 'Per node' },
    { k: 'ha', label: 'When a node shuts down, HA guests', type: 'select', def: ha.shutdown_policy ?? '', options: [['', 'depends: restart or shutdown (default)'], ['conditional', 'depends, set explicitly'], ['freeze', 'wait for the node'], ['failover', 'start on another node'], ['migrate', 'move away first']] },
    { k: 'crs', label: 'HA picks a node', type: 'select', def: crs.ha ?? '', options: [['', 'by number of guests (default)'], ['basic', 'by number of guests, set explicitly'], ['static', 'by the CPU and memory guests are given'], ['dynamic', 'by the CPU and memory guests use']] },
    { k: 'start', label: 'Also pick the best node when a guest starts', type: 'check', def: on(crs['ha-rebalance-on-start'] === '1') },
    { k: 'auto', label: 'Move HA guests by itself to balance the nodes', type: 'check', show: (v) => v.crs === 'static' || v.crs === 'dynamic', def: on(crs['ha-auto-rebalance'] === '1'), help: 'Running guests are moved without asking' },
    { k: 'threshold', label: 'Move when out of balance by', unit: '%', show: auto, def: crs['ha-auto-rebalance-threshold'] ?? '', placeholder: '30', check: num(0, 100), more: true },
    { k: 'margin', label: 'Only if it improves by', unit: '%', show: auto, def: crs['ha-auto-rebalance-margin'] ?? '', placeholder: '10', check: num(0, 100), more: true },
    { k: 'hold', label: 'And stays so for', unit: 'rounds', show: auto, def: crs['ha-auto-rebalance-hold-duration'] ?? '', placeholder: '3', check: num(0), more: true },
  ], (v) => ({
    migration: withParts(o.migration, { type: v.mig_type, network: v.mig_net }, 'type'),
    replication: withParts(o.replication, { type: v.rep_type, network: v.rep_net }, 'type'),
    max_workers: v.max_workers,
    ha: withParts(o.ha, { shutdown_policy: v.ha }),
    crs: withParts(o.crs, { ha: v.crs, 'ha-rebalance-on-start': v.start ? '1' : crs['ha-rebalance-on-start'] === '0' ? '0' : '', 'ha-auto-rebalance': auto(v) ? '1' : crs['ha-auto-rebalance'] === '0' ? '0' : '', 'ha-auto-rebalance-threshold': v.threshold, 'ha-auto-rebalance-margin': v.margin, 'ha-auto-rebalance-hold-duration': v.hold }),
  }));
}

export function editGuestIds(o: any) {
  const n = parts(o['next-id']);

  edit('IDs of new guests', o, [
    { k: 'lower', label: 'From', def: n.lower ?? '', placeholder: '100', check: num(100, 999999999) },
    { k: 'upper', label: 'To', def: n.upper ?? '', placeholder: '1000000', check: (x, v) => num(100, 999999999)(x) ?? (+x > +(v.lower || 100) ? undefined : 'Higher than the first one.') },
    { k: 'unique', label: 'Never reuse the ID of a deleted guest', type: 'check', def: on(n.unique === '1') },
    { k: 'enforce', label: 'Refuse other IDs, instead of only not suggesting them', type: 'check', def: on(n.enforce === '1') },
  ], (v) => ({ 'next-id': withParts(o['next-id'], { lower: v.lower, upper: v.upper, unique: v.unique ? '1' : n.unique === '0' ? '0' : '', enforce: v.enforce ? '1' : n.enforce === '0' ? '0' : '' }) }));
}

export function editTokenPolicy(o: any) {
  const raw = parts(o['token-policy']), p = tokenPolicy(o['token-policy']);
  const flag = (k: string, now: boolean, want: boolean) => (want === now ? raw[k] : want ? '1' : '');
  const days = secToDays(p.max), dated = tokenPolicy({ ...raw, 'max-lifetime': '' }).expiry; // without the end date a longest time implies
  edit('API tokens', o, [
    { k: 'max', label: 'Tokens work for at most', unit: 'days', def: days, placeholder: 'no limit', check: (x) => (/^\d+(\.\d+)?$/.test(x) && +daysToSec(x) >= 1 ? undefined : 'A number of days.'), help: 'Counted from when the end date is set' },
    { k: 'fill', label: 'Give tokens made without an end date the longest time allowed', type: 'check', show: (v) => !!v.max, def: on(p.fill), help: 'Otherwise they are refused, which can break tools that make tokens' },
    { k: 'expiry', label: 'Tokens must have an end date', type: 'check', show: (v) => !v.max, def: on(dated) },
    { k: 'noExtend', label: "The end date of a token can't be moved later", type: 'check', def: on(p.noExtend) },
    { k: 'extendOnNew', label: 'Except when it gets a new secret', type: 'check', show: (v) => !!v.noExtend, def: on(p.extendOnNew) },
    { k: 'privsep', label: 'Tokens must be limited to their own permissions', type: 'check', def: on(p.privsep), help: "No tokens with all rights of their user" },
  ], (v) => ({ 'token-policy': withParts(o['token-policy'], {
    'max-lifetime': v.max === days ? raw['max-lifetime'] : daysToSec(v.max),
    'default-to-max-lifetime': v.max ? flag('default-to-max-lifetime', p.fill, !!v.fill) : undefined,
    'require-expiry': v.max ? undefined : flag('require-expiry', dated, !!v.expiry),
    'disallow-expiry-extension': flag('disallow-expiry-extension', p.noExtend, !!v.noExtend),
    'allow-extension-on-regenerate': v.noExtend ? flag('allow-extension-on-regenerate', p.extendOnNew, !!v.extendOnNew) : undefined,
    'require-privilege-separation': flag('require-privilege-separation', p.privsep, !!v.privsep),
  }) }), 'For tokens made or changed from now on. Existing ones keep working.');
}

const TAG = /^[a-z0-9_][a-z0-9_.+-]*$/i;
const tagsCheck = (x: string) => (tagList(x).every((t) => TAG.test(t)) ? undefined : 'Tags of letters, digits, _ . + -, separated by commas.');
export function editTagRights(o: any) {
  const a = parts(o['user-tag-access']), st = parts(o['tag-style']);
  edit('Tags', o, [
    { k: 'allow', label: 'Users who aren\'t admins may use', type: 'select', wide: true, def: a['user-allow'] ?? '', options: [['', 'any tag (default)'], ['free', 'any tag, set explicitly'], ['existing', 'tags already in use, and the ones below'], ['list', 'only the ones below'], ['none', 'no tags']] },
    { k: 'allowed', label: 'Tags they may use', show: (v) => v.allow === 'existing' || v.allow === 'list', def: tagList(a['user-allow-list']).join(', '), check: tagsCheck, wide: true },
    { k: 'registered', label: 'Tags only admins may set or remove', def: tagList(o['registered-tags']).join(', '), check: tagsCheck, wide: true, placeholder: 'critical, production' },
    { k: 'shape', label: 'Look in the standard page\'s tree', type: 'select', def: st.shape ?? '', options: [['', 'circle (default)'], ['full', 'full name'], ['circle', 'circle, set explicitly'], ['dense', 'small bars'], ['none', 'hidden']], more: true },
    { k: 'ordering', label: 'Order there', type: 'select', def: st.ordering ?? '', options: [['', 'by name (default)'], ['config', 'as set on the guest'], ['alphabetical', 'by name, set explicitly']], more: true },
    { k: 'case', label: 'Upper and lower case make different tags', type: 'check', def: on(st['case-sensitive'] === '1'), more: true },
  ], (v) => ({
    'user-tag-access': withParts(o['user-tag-access'], { 'user-allow': v.allow, 'user-allow-list': v.allow === 'existing' || v.allow === 'list' ? tagList(v.allowed).join(';') : undefined }),
    'registered-tags': tagList(v.registered).join(';'),
    'tag-style': withParts(o['tag-style'], { shape: v.shape, ordering: v.ordering, 'case-sensitive': v.case ? '1' : st['case-sensitive'] === '0' ? '0' : '' }),
  }), '');
}

export function editTagColor(o: any, tag: string) {
  const c = readColors(o['tag-style'])[tag];
  openForm({
    title: `Color of ${tag}`, ok: 'Save',
    fields: [
      { k: 'own', label: 'Use its own color', type: 'check', def: '1' },
      { k: 'bg', label: 'Color', type: 'color', show: (v) => !!v.own, def: c?.bg ?? '#4f8cff' },
      { k: 'text', label: 'Text', type: 'select', show: (v) => !!v.own, def: c?.fg ? 'own' : '', options: [['', 'black or white, what reads best'], ['own', 'own color']] },
      { k: 'fg', label: 'Text color', type: 'color', show: (v) => !!v.own && v.text === 'own', def: c?.fg ?? readable(c?.bg ?? '#4f8cff') },
    ],
    submit: async (v) => { const p = optionChanges(o, { 'tag-style': withColor(o['tag-style'], tag, v.own ? { bg: v.bg, fg: v.text === 'own' ? v.fg : undefined } : null) }); if (Object.keys(p).length) await write('PUT', PATH, p); },
  });
}
