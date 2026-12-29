// Stats export servers: add and edit. Proxmox never gives back the InfluxDB
// token, so an empty token field keeps the stored one.
import { opt, write } from './api';
import { changes } from './guestoptions';
import { base64 } from './certs';
import { openForm, clean, ident, type Field, type Opt, type Vals } from './form.svelte';
import { num } from './editors';

const enc = encodeURIComponent;
const TYPES: Opt[] = [['influxdb', 'InfluxDB'], ['graphite', 'Graphite'], ['opentelemetry', 'OpenTelemetry']];
const DEFAULTS: Record<string, string> = { influxdbproto: 'udp', 'verify-certificate': '1', proto: 'udp', timeout: '1', mtu: '1500', 'max-body-size': '25000000', 'otel-protocol': 'https', 'otel-path': '/v1/metrics', 'otel-compression': 'gzip', 'otel-timeout': '5', 'otel-verify-ssl': '1' };

/** "Name: value" lines to and from what Proxmox stores: JSON in base64. */
export const packPairs = (text: string) => {
  const rows = text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; });
  return rows.length ? base64(JSON.stringify(Object.fromEntries(rows))) : '';
};
export const readPairs = (raw: unknown) => {
  if (!raw) return '';
  try { return Object.entries(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(String(raw)), (c) => c.charCodeAt(0))))).map(([k, v]) => `${k}: ${v}`).join('\n'); } catch { return ''; }
};
const pairs = (x: string) => (x.split('\n').every((l) => !l.trim() || /^[^:\s][^:]*:.+$/.test(l.trim())) ? undefined : 'One per line, like name: value.');

export const metricPort = (type: string, influx?: string) => (type === 'graphite' ? '2003' : type === 'opentelemetry' ? '4318' : influx === 'udp' ? '8089' : '8086');

function fields(is: (v: Vals, t: string) => boolean, o?: any): Field[] {
  const s = (k: string) => String(o?.[k] ?? DEFAULTS[k] ?? '');
  const tick = (k: string) => (s(k) === '0' ? '' : '1');
  const influx = (v: Vals) => is(v, 'influxdb'), http = (v: Vals) => influx(v) && v.influxdbproto !== 'udp';
  const graphite = (v: Vals) => is(v, 'graphite'), otel = (v: Vals) => is(v, 'opentelemetry');
  return [
    { k: 'server', label: 'Server', req: true, def: s('server'), placeholder: 'address or name' },
    { k: 'port', label: 'Port', def: s('port'), check: num(1, 65535), placeholder: 'the usual one', help: 'InfluxDB 8086 (UDP 8089), Graphite 2003, OpenTelemetry 4318' },
    { k: 'influxdbproto', label: 'Protocol', type: 'select', show: influx, def: o ? s('influxdbproto') : 'http', options: [['http', 'HTTP (InfluxDB 2)'], ['https', 'HTTPS (InfluxDB 2)'], ['udp', 'UDP (InfluxDB 1)']] },
    { k: 'organization', label: 'Organization', show: http, def: s('organization') },
    { k: 'bucket', label: 'Bucket', show: http, def: s('bucket') },
    { k: 'token', label: 'Token', type: 'password', show: http, wide: true, help: o ? 'Empty: keep the stored one' : undefined },
    { k: 'verify-certificate', label: "Check the server's certificate", type: 'check', show: (v) => influx(v) && v.influxdbproto === 'https', def: tick('verify-certificate') },
    { k: 'api-path-prefix', label: 'Path before /api2', show: http, def: s('api-path-prefix'), help: 'For a server behind a reverse proxy', more: true },
    { k: 'max-body-size', label: 'Largest request', unit: 'bytes', show: http, def: s('max-body-size'), check: num(1), more: true },
    { k: 'proto', label: 'Protocol', type: 'select', show: graphite, def: s('proto'), options: [['udp', 'UDP'], ['tcp', 'TCP']] },
    { k: 'path', label: 'Path', show: graphite, def: s('path'), placeholder: 'proxmox' },
    { k: 'timeout', label: 'Give up after', unit: 's', show: (v) => graphite(v) && v.proto === 'tcp', def: s('timeout'), check: num(0), more: true },
    { k: 'mtu', label: 'Largest packet (MTU)', unit: 'bytes', show: (v) => (graphite(v) && v.proto === 'udp') || (influx(v) && v.influxdbproto === 'udp'), def: s('mtu'), check: num(512, 65536), more: true },
    { k: 'otel-protocol', label: 'Protocol', type: 'select', show: otel, def: s('otel-protocol'), options: [['https', 'HTTPS'], ['http', 'HTTP']] },
    { k: 'otel-path', label: 'Path', show: otel, def: s('otel-path') },
    { k: 'otel-verify-ssl', label: "Check the server's certificate", type: 'check', show: (v) => otel(v) && v['otel-protocol'] === 'https', def: tick('otel-verify-ssl') },
    { k: 'otel-headers', label: 'Extra headers', type: 'textarea', show: otel, def: readPairs(o?.['otel-headers']), placeholder: 'Authorization: Bearer …', check: pairs, help: 'One per line' },
    { k: 'otel-resource-attributes', label: 'Extra labels on every value', type: 'textarea', show: otel, def: readPairs(o?.['otel-resource-attributes']), placeholder: 'environment: home', check: pairs, more: true },
    { k: 'otel-compression', label: 'Compression', type: 'select', show: otel, def: s('otel-compression'), options: [['gzip', 'gzip'], ['none', 'none']], more: true },
    { k: 'otel-timeout', label: 'Give up after', unit: 's', show: otel, def: s('otel-timeout'), check: num(1, 10), more: true },
    { k: 'on', label: 'Send stats to it', type: 'check', def: o?.disable ? '' : '1' },
  ];
}

/** What the form means in Proxmox's own setting names. */
function wanted(type: string, v: Vals, o?: any): Record<string, string | undefined> {
  const { id: _i, type: _t, on, token, port, server, ...rest } = v;
  const out: Record<string, string | undefined> = { ...rest, disable: on ? '0' : '1', token: token || undefined };
  for (const k of ['verify-certificate', 'otel-verify-ssl']) if (k in out) out[k] = out[k] ? '1' : '0';
  for (const k of ['otel-headers', 'otel-resource-attributes']) if (k in out) out[k] = out[k] === readPairs(o?.[k]) ? undefined : packPairs(out[k] ?? '');
  void type; void port; void server;
  return out;
}
const target = (type: string, v: Vals) => ({ server: v.server.trim(), port: v.port || metricPort(type, v.influxdbproto) });

export const addMetricServer = () => openForm({
  title: 'Add a stats export server',
  fields: [{ k: 'type', label: 'Type', type: 'select', options: TYPES }, { k: 'id', label: 'Name', req: true, check: ident }, ...fields((v, t) => v.type === t)],
  submit: async (v) => { await write('POST', `/cluster/metrics/server/${enc(v.id)}`, clean({ type: v.type, ...target(v.type, v), ...changes({}, wanted(v.type, v), { ...DEFAULTS, disable: '0' }) })); },
});

const idOf = (m: any): string => m.id ?? m.name;
export async function editMetricServer(m: any) {
  const o = { ...m, ...(await opt<any>(`/cluster/metrics/server/${enc(idOf(m))}`)) };
  openForm({
    title: `Edit ${idOf(m)}`, ok: 'Save',
    fields: fields((_, t) => t === m.type, o),
    // Proxmox wants the address in every change, and refuses the type.
    submit: async (v) => {
      const to = target(m.type, v), p = changes(o, wanted(m.type, v, o), { ...DEFAULTS, disable: '0' });
      if (Object.keys(p).length || to.server !== o.server || to.port !== String(o.port)) await write('PUT', `/cluster/metrics/server/${enc(idOf(m))}`, { ...to, ...p });
    },
  });
}
