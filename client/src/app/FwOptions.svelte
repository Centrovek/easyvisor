<script lang="ts">
  // One firewall's options, a tile per group, with what differs from Proxmox's defaults marked.
  import { FactsTile } from './tiles';
  import { optText, optValue, type FwOpt } from '../lib/nodefw';

  let { opts, cfg, edit, no = '' }: { opts: FwOpt[]; cfg: any; edit: () => void; /** why the user can't change them */ no?: string } = $props();
  const groups = $derived([...new Set(opts.map((o) => o.group))]);
</script>

{#each groups as g (g)}<FactsTile title={g} onEdit={edit} {no} facts={opts.filter((o) => o.group === g).map((o) => {
  const x = optValue(o, cfg);
  return { label: o.label, help: o.help, val: optText(o, x.value), changed: x.changed, isDefault: !x.changed };
})} />{/each}
