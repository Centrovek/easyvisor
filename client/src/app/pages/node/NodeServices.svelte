<script lang="ts">
  // A node's system services: the main ones first, the rest under Advanced.
  // Stopping and restarting ask first; the rules are in lib/nodeopts.ts.
  import { said } from '../../../lib/lang';
  import { ListTile, Page, type Extra } from '../../tiles';
  import { advanced } from '../../../lib/advanced.svelte';
  import { need } from '../../../lib/rights.svelte';
  import { kept, write, waitTask, taskOk } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { ask } from '../../../lib/confirm.svelte';
  import { svcOps, svcAsk, svcRuns as ok, logLines, type SvcOp } from '../../../lib/nodeopts';
  import { serviceLog } from '../../../lib/nodeoptforms';

  let { node }: { node: string } = $props();
  let svc = $state<any[] | null>(null);
  let busy = $state('');

  const D: Record<string, string> = { pveproxy: 'Web UI and API', pvedaemon: 'API worker', pvestatd: 'Collects status', 'pve-cluster': 'Cluster config filesystem', corosync: 'Cluster membership', 'pve-ha-lrm': 'Runs HA guests on this node', 'pve-ha-crm': 'HA cluster manager', pvescheduler: 'Backups and replication on schedule', 'pve-firewall': 'Firewall', chrony: 'Time sync', postfix: 'Mail for notifications', spiceproxy: 'SPICE consoles', sshd: 'SSH', cron: 'Scheduled jobs', 'systemd-journald': 'System log', ksmtuned: 'Memory sharing (KSM)', lxcfs: 'Container resource views', qmeventd: 'VM event handling', 'pve-lxc-syscalld': 'Container system calls', 'proxmox-firewall': 'Firewall (nftables)', 'pvefw-logger': 'Firewall log' };
  const MAIN = ['pveproxy', 'pve-cluster', 'corosync', 'pve-ha-lrm', 'pve-ha-crm', 'pvescheduler', 'chrony'];
  const rows = $derived((svc ?? []).filter((x) => advanced.on || MAIN.includes(x.name) || (!ok(x) && x['unit-state'] === 'enabled')).sort((a, b) => Number(!MAIN.includes(a.name)) - Number(!MAIN.includes(b.name)) || a.name.localeCompare(b.name)));
  const broken = $derived((svc ?? []).filter((x) => !ok(x) && x['unit-state'] === 'enabled').length);

  async function load() { svc = (await kept<any[]>(`/nodes/${node}/services`)) ?? svc; }
  $effect(() => live(load));

  const ICON: Record<SvcOp, string> = { start: '▶', stop: '■', reload: '↺', restart: '⟳' };
  const OP: Record<SvcOp, string> = { start: 'Start', stop: 'Stop', reload: 'Reload', restart: 'Restart' };
  async function run(op: SvcOp, name: string) {
    const a = svcAsk(op, name);
    if (!(await ask({ level: a.level, name: node, title: `${OP[op]} ${name} on ${node}?`, body: D[name] ? `${D[name]}.` : '', facts: a.facts, ok: OP[op], danger: op === 'stop' }))) return;
    busy = name;
    const failed = (body: string) => ask({ level: 'block', title: `${name}: ${OP[op].toLowerCase()} failed`, body });
    try {
      const st = await waitTask(node, await write<string>('POST', `/nodes/${node}/services/${name}/${op}`));
      if (!taskOk(st)) failed(st);
    } catch (e) { failed((e as Error).message); }
    busy = '';
    load();
  }
  async function log(x: any) {
    const l = await serviceLog(node, x);
    ask({ level: 'block', title: `Log of ${x.name}`, body: l ? `The last lines on ${node}, newest first.` : "Couldn't read the log.", pre: l ? logLines(l).reverse().join('\n') || '(empty)' : undefined });
  }
  /** Why the user can't change these. */
  const no = $derived(need('Sys.Modify', `/nodes/${node}`));
</script>

<Page title="Services" {node} sub={svc && [broken > 0 && { text: 'Some enabled services are not running.', tone: 'warn' }, advanced.on ? '' : `The main services. Turn on “Show advanced details” in your menu to see all ${svc.length}.`]}>
  <ListTile title="System services" many={(['start', 'restart', 'stop'] as const).map((op) => ({ label: OP[op], look: op === 'stop' ? 'bad' as const : undefined, fits: (x: any) => svcOps(x).includes(op), no: () => no, run: (x: any) => run(op, x.name) }))} rows={svc && rows} key={(x) => x.name} sort="given" what="this node's services" path={`/nodes/${node}/services`} filters={[['Not running', (x) => !ok(x)]]} cols={[
    { label: 'Service', get: (x) => x.name },
    { label: 'What it does', get: (x) => D[x.name] ?? x.desc, search: true },
    { label: 'Status', get: (x) => (busy === x.name ? { dot: 'u', text: 'working…' } : [{ dot: ok(x) || ['disabled', 'static'].includes(x['unit-state']) ? '' : 'b', text: said(x.state ?? x['active-state']) }, x['unit-state'] === 'disabled' && '· disabled']), card: 'body' },
  ]} acts={(x) => ({ label: x.name, extra: [
    ...svcOps(x).filter((op) => op !== 'reload' || advanced.on).map((op): Extra => [ICON[op], OP[op], () => run(op, x.name), busy ? 'Wait until the running action is done' : no]),
    ['☰', 'Log', () => log(x), need('Sys.Syslog', `/nodes/${node}`)]] })} />
</Page>
