// The question before the agent is put on a node, the same wherever it is needed.
import { ask, type DialogSpec } from './confirm.svelte';
import { AGENT_PATH, AGENT_VERSION } from './agentproto';
import type { InstallAsk } from './agent.svelte';

/** `then` finishes the button: "Install and …". */
export const askInstall = (node: string, then: string, alt?: DialogSpec['alt']): InstallAsk => (need, found) => ask({ level: 'quick', alt,
  title: need === 'install' ? `Put the Easyvisor agent on ${node}?` : `Update the Easyvisor agent on ${node}?`, ok: `${need === 'install' ? 'Install' : 'Update'} and ${then}`,
  body: need === 'install' ? `${node} doesn't have it yet. It is one small script, and this is only needed once for the node.` : `${node} has ${found === 'broken' ? "a copy that doesn't run" : `version ${found}`}, and this Easyvisor needs ${AGENT_VERSION}.`,
  facts: [{ t: `Goes to ${AGENT_PATH}. Everyone on the node can run it, only root can change it` }, { t: 'Runs only while Easyvisor or a shell you keep is using it' }] });
