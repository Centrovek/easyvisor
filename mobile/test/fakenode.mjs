// A stand-in for a Proxmox VE node, only as real as the app's checks need:
// HTTPS with a self-signed certificate, the sign-in, a small made-up cluster,
// and a console page whose websocket echoes. Nothing here is Proxmox code.
//   node fakenode.mjs <port> <cert.pem> <key.pem> [folder with the web build]
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { join, normalize } from 'node:path';

const [port = '8006', cert, key, web, nextCert, nextKey] = process.argv.slice(2);
const TICKET = 'PVE:root@pam:00000000::fake';
const GB = 2 ** 30;
const node = (n, cpu, mem) => ({ type: 'node', id: `node/${n}`, node: n, status: 'online', cpu, maxcpu: 8, mem: mem * GB, maxmem: 32 * GB, disk: 20 * GB, maxdisk: 100 * GB, uptime: 864000 });
const guest = (type, vmid, name, n, status = 'running') => ({ type, id: `${type}/${vmid}`, vmid, name, node: n, status, template: 0, cpu: status === 'running' ? 0.07 : 0, maxcpu: 2, mem: status === 'running' ? 1.4 * GB : 0, maxmem: 4 * GB, disk: 5 * GB, maxdisk: 32 * GB, uptime: status === 'running' ? 7200 : 0 });
const resources = [
  node('fake1', 0.12, 11), node('fake2', 0.55, 23), node('fake3', 0.03, 6),
  guest('qemu', 100, 'web-frontend', 'fake1'), guest('qemu', 101, 'database', 'fake2'), guest('qemu', 102, 'windows-build-machine', 'fake2', 'stopped'),
  guest('lxc', 200, 'dns', 'fake1'), { ...guest('lxc', 201, 'reverse-proxy', 'fake3'), disk: 30.5 * GB, cpu: 0.02, mem: 3.9 * GB },
  { ...guest('lxc', 203, 'media-server-with-a-long-name', 'fake2'), disk: 31.8 * GB, cpu: 0.61, mem: 0.1 * GB }, guest('lxc', 202, 'paperless', 'fake3', 'stopped'),
  ...['fake1', 'fake2', 'fake3'].map((n) => ({ type: 'storage', id: `storage/${n}/local`, storage: 'local', node: n, status: 'available', disk: 30 * GB, maxdisk: 100 * GB, content: 'iso,backup,vztmpl', plugintype: 'dir', shared: 0 })),
];
const now = () => Math.floor(Date.now() / 1000);
const tasks = () => ['vzdump', 'qmstart', 'vzstart', 'aptupdate'].map((type, i) => ({ upid: `UPID:fake1:0000${i}:0000:${(now() - 600 * (i + 1)).toString(16)}:${type}:10${i}:root@pam:`, node: 'fake1', type, id: `10${i}`, user: 'root@pam', starttime: now() - 600 * (i + 1), endtime: now() - 600 * (i + 1) + 40, status: i === 0 ? 'job errors' : 'OK' }));
const ALL = Object.fromEntries('Sys.Audit Sys.Modify Sys.Console Sys.PowerMgmt Sys.Syslog VM.Audit VM.Console VM.PowerMgmt VM.Allocate VM.Clone VM.Migrate VM.Snapshot VM.Backup VM.Config.Disk VM.Config.CPU VM.Config.Memory VM.Config.Network VM.Config.Options VM.Config.HWType VM.Config.Cloudinit VM.Config.CDROM Datastore.Audit Datastore.Allocate Datastore.AllocateSpace Datastore.AllocateTemplate Permissions.Modify User.Modify Pool.Audit Pool.Allocate SDN.Audit SDN.Use SDN.Allocate Mapping.Audit Mapping.Use Mapping.Modify Realm.Allocate Realm.AllocateUser Group.Allocate'.split(' ').map((p) => [p, 1]));

function api(method, path, body) {
  if (path === '/access/domains') return [{ realm: 'pam', type: 'pam', comment: 'Linux PAM', default: 1 }, { realm: 'pve', type: 'pve', comment: 'Proxmox VE' }];
  if (path === '/access/ticket') return { ticket: TICKET, CSRFPreventionToken: 'fake:token', username: body.get('username') };
  if (method !== 'GET') return null;
  if (path === '/version') return { version: '9.1.2', release: '9.1', repoid: 'fake' };
  if (path === '/cluster/resources') return resources;
  if (path === '/cluster/tasks') return tasks();
  if (/^\/nodes\/\w+\/tasks$/.test(path)) return tasks();
  if (path === '/cluster/options') return {};
  if (path === '/cluster/status') return [{ type: 'cluster', id: 'cluster', name: 'fake', nodes: 3, quorate: 1, version: 3 }, ...['fake1', 'fake2', 'fake3'].map((name, i) => ({ type: 'node', id: `node/${name}`, name, ip: `10.0.2.${i + 2}`, online: 1, local: i ? 0 : 1, nodeid: i + 1 }))];
  if (path === '/access/permissions') return { '/': ALL };
  if (path === '/nodes') return resources.filter((r) => r.type === 'node');
  const m = path.match(/^\/nodes\/([^/]+)\/(.*)$/);
  if (m) {
    const n = resources.find((r) => r.type === 'node' && r.node === m[1]);
    if (m[2] === 'status') return { uptime: 864000, cpu: n.cpu, wait: 0.01, loadavg: ['0.42', '0.31', '0.30'], cpuinfo: { model: 'Made-up CPU', cores: 4, cpus: 8, sockets: 1, mhz: '3000' }, memory: { used: n.mem, total: n.maxmem, free: n.maxmem - n.mem }, swap: { used: 0, total: 8 * GB, free: 8 * GB }, rootfs: { used: n.disk, total: n.maxdisk, avail: n.maxdisk - n.disk, free: n.maxdisk - n.disk }, pveversion: 'pve-manager/9.1.2/fake', kversion: 'Linux 6.17.0-fake', 'current-kernel': { release: '6.17.0-fake' } };
    if (/^(qemu|lxc)\/\d+\/status\/current$/.test(m[2])) { const g = resources.find((r) => r.id === m[2].split('/').slice(0, 2).join('/')); return { ...g, cpus: g.maxcpu, qmpstatus: g.status, ha: { managed: 0 } }; }
    if (/^qemu\/\d+\/config$/.test(m[2])) return { name: 'web-frontend', cores: 2, sockets: 1, memory: '4096', cpu: 'host', ostype: 'l26', boot: 'order=scsi0', scsihw: 'virtio-scsi-single', scsi0: 'local-lvm:vm-100-disk-0,iothread=1,size=32G', net0: 'virtio=BC:24:11:00:00:01,bridge=vmbr0,firewall=1', digest: 'x', onboot: 1 };
    if (/^lxc\/\d+\/config$/.test(m[2])) return { hostname: 'dns', cores: 2, memory: 4096, swap: 512, ostype: 'debian', arch: 'amd64', unprivileged: 1, rootfs: 'local-lvm:vm-200-disk-0,size=32G', net0: 'name=eth0,bridge=vmbr0,hwaddr=BC:24:11:00:00:02,ip=dhcp,type=veth', digest: 'x' };
    if (/rrddata$/.test(m[2])) return Array.from({ length: 70 }, (_, i) => ({ time: now() - (70 - i) * 60, cpu: 0.2 + 0.15 * Math.sin(i / 6), memused: 11 * GB, memtotal: 32 * GB, mem: 1.4 * GB, maxmem: 4 * GB, netin: 9e4, netout: 4e4, diskread: 1e4, diskwrite: 5e4, loadavg: 0.4, iowait: 0.01 }));
    if (m[2] === 'storage') return [{ storage: 'local', type: 'dir', content: 'iso,backup,vztmpl', active: 1, enabled: 1, shared: 0, used: 30 * GB, total: 100 * GB, avail: 70 * GB }];
  }
  return [];
}

// The two things a stock console page does that the app has to allow: scripts from the node, and a websocket with the cookie.
const CONSOLE = `<!doctype html><html><head><meta name="viewport" content="width=device-width"><title>console</title></head><body style="background:#000;color:#8f8;font:14px monospace"><pre id="o">connecting</pre><script>
const ws=new WebSocket('wss://'+location.host+'/api2/json/nodes/fake1/vncwebsocket?port=5900&vncticket=x','binary');ws.binaryType='arraybuffer';
ws.onopen=()=>{o.textContent='connected\\nroot@fake1:~# ';document.body.dataset.ws='open';ws.send('hello')};ws.onclose=()=>{document.body.dataset.ws='closed'};
</script></body></html>`;
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', webp: 'image/webp' };
const signedIn = (req) => decodeURIComponent((req.headers.cookie ?? '').match(/PVEAuthCookie=([^;]+)/)?.[1] ?? '') === TICKET;

const server = createServer({ cert: readFileSync(cert), key: readFileSync(key) }, (req, res) => {
  const url = new URL(req.url, 'https://x');
  const send = (status, type, data) => { res.writeHead(status, { 'Content-Type': type }); res.end(data); };
  if (url.pathname.startsWith('/api2/json/')) {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const path = url.pathname.slice(10), body = new URLSearchParams(raw);
      const json = (status, o) => send(status, 'application/json', JSON.stringify(o));
      if (path === '/access/ticket' && ![TICKET, 'secret'].includes(body.get('password'))) return json(401, { data: null });
      if (!['/access/ticket', '/access/domains'].includes(path) && !signedIn(req)) return json(401, { data: null });
      json(200, { data: api(req.method, path, body) });
    });
    return;
  }
  // from here on the node shows its other certificate, also to who was connected already
  if (nextCert && url.pathname === '/test/renew') {
    server.setSecureContext({ cert: readFileSync(nextCert), key: readFileSync(nextKey) });
    res.on('finish', () => setTimeout(() => server.closeAllConnections(), 100));
    return send(200, 'text/plain', 'renewed');
  }
  if (url.searchParams.has('console')) return signedIn(req) ? send(200, 'text/html', CONSOLE) : send(401, 'text/plain', 'no');
  if (web && url.pathname.startsWith('/app/')) {
    const f = join(web, normalize(url.pathname.slice(5) || 'index.html'));
    if (existsSync(f)) return send(200, TYPES[f.split('.').pop()] ?? 'application/octet-stream', readFileSync(f));
  }
  send(url.pathname === '/' ? 200 : 404, 'text/html', '<title>fake - Proxmox Virtual Environment</title>The stand-in node');
});

server.on('upgrade', (req, socket) => {
  if (!signedIn(req)) return socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n');
  const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: binary\r\n\r\n`);
  socket.on('error', () => {});
  socket.on('data', () => socket.write(Buffer.from([0x82, 2, 0x4f, 0x4b])));
});
server.listen(+port, () => console.log(`stand-in node on ${port}`));
