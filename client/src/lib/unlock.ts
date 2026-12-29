// Unlocking a container. Proxmox only does it on the node's command line, so
// Easyvisor's web server or agent does it, or the person runs the command in a shell.
import { ask, guestDialog, guestFacts, type DialogSpec } from './confirm.svelte';
import { changed } from './api';
import type { Res } from './cluster.svelte';
import { unlockCommand } from './clonerules';
import { openConsole } from './consoles.svelte';
import { askServer, serves } from './server.svelte';
import { askInstall } from './agentask';
import { agentDo, canStartAgent, signedInAs, startAgent } from './agent.svelte';

/** The command, and a shell with it already typed. `why` says why Easyvisor doesn't do it itself. */
function byHand(g: Res, why: string, facts: DialogSpec['facts'] = []): DialogSpec {
  return { level: 'quick', title: `Unlock ${g.name}`, ok: `Open a shell on ${g.node}`, pre: unlockCommand(g), facts,
    body: `${why} You can run this in a shell on ${g.node}. Only do it if nothing is still working on the container.` };
}

async function openByHand(g: Res, why: string, facts?: DialogSpec['facts']) {
  if (await ask(byHand(g, why, facts))) openConsole({ kind: 'shell', node: g.node!, run: unlockCommand(g) });
}

/** Unlock a container, asking first. `progress` hears what is happening, for the button. */
export async function unlockContainer(g: Res, progress: (text: string) => void): Promise<void> {
  const node = g.node!, name = g.name ?? String(g.vmid);
  const [f] = await Promise.all([guestFacts('lxc', node, g.vmid!, false), askServer()]);
  if (!f.lock) return void ask({ level: 'block', title: `${name} isn't locked`, body: 'Its lock is already gone.' });
  const busy: DialogSpec['facts'] = f.busy.length ? [{ k: 'w', t: `A task is still running on it (${f.busy.join(', ')})` }] : [];

  if (!canStartAgent()) return openByHand(g, `Removing a container's lock needs root on ${node}. You're signed in as ${signedInAs()}, so the shell asks for a Linux login that can use root there.`, busy);

  const self = { label: 'Run it myself…', run: () => void openByHand(g, "Proxmox only removes a container's lock from the node's command line.", busy) };
  const d = guestDialog('unlock', 'container', name, f);
  if (!(await ask({ ...d, body: serves(node) ? d.body : `${d.body} Easyvisor's agent does this, in a root shell on ${node}.`, alt: self }))) return;

  try {
    if (!serves(node)) progress('Starting the agent…');
    const ok = await startAgent(node, askInstall(node, 'unlock', self));
    if (!ok) return;
    progress('Unlocking…');
    const r = await agentDo<{ was: string | null }>(node, 'unlock', { vmid: String(g.vmid), lock: f.lock });
    await ask({ level: 'block', title: `${name} is unlocked`, body: r.was ? `Removed its “${r.was}” lock.` : 'Its lock was already gone.' });
  } catch (e) {
    await ask({ level: 'block', title: `Couldn't unlock ${name}`, body: (e as Error).message, alt: self });
  } finally {
    progress('');
    changed();
  }
}
