// Links to Easyvisor on the other nodes, for when the node a page comes from
// goes off. Behind a proxy (a name, without a port) neither the port nor the
// other nodes' names are known, so there they are only named.
import type { Cell } from '../app/tiles/types';

type Here = Pick<Location, 'hostname' | 'port' | 'pathname'>;
const isIp = (h: string) => /^\d+(\.\d+){3}$/.test(h) || h.includes(':');

export function onOtherNodes(l: { name: string; ip?: string }[], hash: string, here: Here = location): Cell[] {
  const sure = !!here.port || isIp(here.hostname), at = (ip: string) => (ip.includes(':') ? `[${ip}]` : ip);
  const cells = l.flatMap((n, i): Cell[] => [i ? '·' : '', sure && n.ip ? { text: n.name, href: `https://${at(n.ip)}:${here.port || 443}${here.pathname}#${hash}` } : { text: n.name }]);
  return sure || !l.length ? cells : [...cells, { br: true, text: 'Open Easyvisor there the way you usually do.' }];
}
