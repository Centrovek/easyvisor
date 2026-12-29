// The Pool field of the forms that make a guest. A user whose rights are only
// on pools has to pick one: without it, Proxmox refuses the new guest.
import { opt } from './api';
import type { Field, Opt } from './form.svelte';
import { need, places } from './rights.svelte';

export function poolField(): Field {
  const mine = places('VM.Allocate', '/pool/');
  const must = !!need('VM.Allocate', '/vms/new') && mine.length > 0;
  const none: Opt = ['', 'none'];
  return {
    k: 'pool', label: 'Pool', type: 'select', req: must, more: !must, def: must ? mine[0] : '',
    help: must ? 'Your rights to create guests are on a pool' : undefined,
    options: async () => {
      if (must) return mine.map((p): Opt => [p, p]);
      const seen = ((await opt<{ poolid: string }[]>('/pools')) ?? []).map((p) => p.poolid);
      return [none, ...[...new Set([...seen, ...mine])].sort().map((p): Opt => [p, p])];
    },
  };
}
