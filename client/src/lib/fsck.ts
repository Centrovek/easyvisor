// Checking a container's filesystem. Proxmox only does it on the node's command
// line, so Easyvisor's web server or agent does it as a task, or the person runs the command
// in a shell. The task goes on when this page closes.
import { opt, taskOk, waitTask } from './api';
import { askInstall } from './agentask';
import { agentDo, canStartAgent, signedInAs, startAgent } from './agent.svelte';
import type { Res } from './cluster.svelte';
import { ask, guestFacts } from './confirm.svelte';
import { openConsole } from './consoles.svelte';
import { askServer, serves } from './server.svelte';
import { openForm, type Vals } from './form.svelte';
import { fsckCommand, fsckDisks, fsckResult, type FsckResult } from './fsckrules';
import { base } from './guest.svelte';
import { readLines } from './logview.svelte';

async function byHand(g: Res, cmd: string, why: string) {
  if (await ask({ level: 'quick', title: `Check ${g.name}'s filesystem`, ok: `Open a shell on ${g.node}`, pre: cmd, body: `${why} You can run this in a shell on ${g.node}.` })) openConsole({ kind: 'shell', node: g.node!, run: cmd });
}

export async function checkFilesystem(g: Res): Promise<void> {
  const node = g.node!, name = g.name ?? String(g.vmid);
  const [f, cfg] = await Promise.all([guestFacts('lxc', node, g.vmid!, false), opt<Record<string, unknown>>(base('ct', g) + '/config'), askServer()]);
  if (f.running) return void ask({ level: 'block', title: `${name} is running`, body: 'Shut it down first. A filesystem can only be checked while nothing uses it.' });
  if (f.lock) return void ask({ level: 'block', title: `${name} is locked`, body: `It has the “${f.lock}” lock, so something may be working on it.` });
  const disks = fsckDisks(cfg ?? {});
  if (!disks.length) return void ask({ level: 'block', title: `${name} has no disk to check`, body: 'fsck only works on disks that hold a filesystem of their own. This container is in a folder or on a ZFS or Btrfs volume, which its storage checks instead.' });
  if (!canStartAgent()) return byHand(g, fsckCommand(g.vmid!, disks[0][0], false), `Checking a container's filesystem needs root on ${node}. You're signed in as ${signedInAs()}, so the shell asks for a Linux login that can use root there.`);

  let result: FsckResult | null = null;
  openForm({
    title: `Check ${name}'s filesystem`, ok: 'Check', long: true,
    intro: serves(node) ? 'Looks for errors with fsck and repairs what it safely can. The container has to stay stopped until it is done.'
      : `Looks for errors with fsck and repairs what it safely can. The container has to stay stopped until it is done. Easyvisor's agent does this, in a root shell on ${node}.`,
    warn: f.busy.length ? `A task is still running on it (${f.busy.join(', ')}).` : undefined,
    fields: [
      { k: 'disk', label: 'Disk', type: 'select', options: disks, def: disks[0][0] },
      { k: 'force', label: 'Check even if it looks clean', type: 'check', help: 'Reads the whole filesystem, which can take minutes on a large disk' },
    ],
    submit: async (v: Vals, ctx) => {
      if (!serves(node)) ctx.say('Starting the agent…');
      if (!(await startAgent(node, askInstall(node, 'check')))) throw new Error(`Nothing was checked. You can also run “${fsckCommand(g.vmid!, v.disk, !!v.force)}” in a shell on ${node}.`);
      return { ...(await agentDo<{ upid: string }>(node, 'fsck', { vmid: String(g.vmid), disk: v.disk, force: !!v.force })), node };
    },
    wait: async (n, upid) => {
      const st = await waitTask(n, upid, 6 * 3600);
      if (st === 'timeout') return st;
      result = fsckResult(await readLines(`/nodes/${n}/tasks/${encodeURIComponent(upid)}/log`, 0), taskOk(st));
      return 'OK';
    },
    done: () => { if (result) setTimeout(() => ask({ level: 'block', title: result!.title, body: result!.body })); },
  });
}
