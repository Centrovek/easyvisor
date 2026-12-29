<script lang="ts">
  // The rules of a firewall as a plain list: source and destination as Proxmox
  // keeps them, one row per rule, a security group as one row.
  import type { Snippet } from 'svelte';
  import { keysOf } from './tiles/cell';
  import { MediaQuery } from 'svelte/reactivity';
  import { ListTile, type Act, type Cell, type Empty, type Frame, type Many } from './tiles';
  import type { DotState } from '../lib/status';
  import { basicOf, type Basic } from '../lib/fwlines';

  let { rules, after = [], acts, empty, actions, many, ...frame }: Frame & { /** what can be done with several rules */ many?: Many<any>[]; rules: any[] | null; /** the cluster's rules, read after a node's; not changed here */ after?: any[]; acts: (r: any) => Act | null; empty?: Empty; actions?: Snippet } = $props();
  const rows = $derived(rules && [...rules.map((r) => basicOf(r)), ...after.map((r) => basicOf(r, true))]);
  const keys = $derived.by(() => { const l = rows ?? [], k = keysOf(l.map((b) => { const { pos: _, digest: __, ...r } = b.rule; return `${b.cluster ? 'c' : ''}${JSON.stringify(Object.entries(r).sort())}`; })); return new Map(l.map((b, i) => [b, k[i]])); });
  const DIRS: Record<string, string> = { in: 'In', out: 'Out', forward: 'Forwarded' };
  const DOTS: Record<string, DotState> = { ACCEPT: '', DROP: 'b', REJECT: 'w' };
  const phone = new MediaQuery('max-width: 700px');
  /** Several entries under each other would make rows tall, so they stand in one line. */
  const list = (l: string[]): Cell => [...new Set(l)].join(', ');
  const action = (b: Basic): Cell => (b.group ? ['Security group', { text: b.group, strong: true }] : { dot: DOTS[b.action] ?? 'o', text: b.action });
</script>

<ListTile {...frame} delMany={false} many={many?.map((m): Many<Basic> => ({ label: m.label, look: m.look, no: (b) => m.no?.(b.rule) ?? '', fits: (b) => !b.cluster && (m.fits?.(b.rule) ?? true), all: (l, say) => m.all?.(l.map((b) => b.rule), say) }))} {actions} {rows} {empty} fixed min={10} pick={false} view={phone.current ? 'cards' : 'list'} key={(b) => keys.get(b) ?? ''} off={(b) => !b.rule.enable}
  group={after.length ? (b) => (b.cluster ? ['From the', { text: "cluster's rules", to: 'firewall' }] : "This hypervisor's rules") : undefined}
  acts={(b) => (b.cluster ? null : acts(b.rule))} cols={[
    { label: '#', get: (b) => String(b.rule.pos), mute: true, card: false },
    { label: 'Action', get: action, search: true, card: 'head' },
    { label: 'Direction', get: (b) => DIRS[b.rule.type] ?? '', card: 'sub' },
    { label: 'Protocol', get: (b) => list(b.protos), search: true, mono: true, card: 'body' },
    { label: 'Source', get: (b) => list(b.sources), search: true, mono: true, card: 'body' },
    { label: 'Src port/service', get: (b) => list(b.srcPorts), search: true, mono: true, adv: true, card: 'body' },
    { label: 'Destination', get: (b) => list(b.dests), search: true, mono: true, card: 'body' },
    { label: 'Dest port/service', get: (b) => list(b.dstPorts), search: true, mono: true, card: 'body' },
    { label: 'Interface', get: (b) => b.rule.iface ?? '', search: true, card: 'body' },
    { label: 'Log', get: (b) => (b.rule.log && b.rule.log !== 'nolog' ? b.rule.log : 'off'), adv: true, card: 'body' },
    { label: 'Note', get: (b) => b.rule.comment, search: true, mute: true, card: 'body' },
  ]} />
