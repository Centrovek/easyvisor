<script lang="ts">
  // Route maps (rules that accept, refuse or change routes) and the prefix
  // lists they refer to. Used by EVPN controllers and fabrics.
  import { keysOf } from '../../tiles/cell';
  import { CustomTile, ListTile, NoticeTile, Page, type Cell } from '../../tiles';
  import { need } from '../../../lib/rights.svelte';
  import SdnChanges from '../../SdnChanges.svelte';
  import { waits } from '../../sdnmark';
  import { sdn, watchSdn } from '../../../lib/sdnstate.svelte';
  import { routeMapForm, delRouteMapEntry, addPrefixList, prefixEntryForm, delPrefixEntry, delPrefixList } from '../../../lib/sdnforms';
  import { MATCH, SET, byMap, lineText, next, parseProps, prefixText, stateOf } from '../../../lib/sdn';

  $effect(() => watchSdn());
  const maps = $derived(byMap(sdn.lists.routeMaps));
  const entries = $derived(sdn.lists.routeMaps.filter((e) => stateOf(e) !== 'deleted'));
  const usedBy = (id: string) => [
    ...sdn.lists.controllers.map(next).filter((c) => c['route-map-in'] === id || c['route-map-out'] === id).map((c) => `controller ${c.controller}`),
    ...new Set(sdn.lists.routeMaps.map(next).filter((e) => e.call === id).map((e) => `route map ${e['route-map-id']}`))].join(', ');
  const listUsedBy = (id: string) => [
    ...sdn.lists.fabrics.map(next).filter((f) => f.route_filter === id).map((f) => `fabric ${f.id}`),
    ...new Set(sdn.lists.routeMaps.map(next).filter((e) => [e.match ?? []].flat().map(parseProps).some((m) => m.key?.endsWith('prefix-list') && m.value === id)).map((e) => `route map ${e['route-map-id']}`))].join(', ');
  const lines = (defs: typeof MATCH, x: unknown) => [x ?? []].flat().map((l) => lineText(defs, l));
  const AFTER: Record<string, string> = { 'on-match-next': 'then tries the next entry', 'on-match-goto': 'then goes to entry', continue: 'then continues at entry' };
  const after = (e: any) => { const p = parseProps(e['exit-action']); return [e.call && `also runs ${e.call}`, p.key && `${AFTER[p.key] ?? p.key} ${p.value ?? ''}`.trim()].filter(Boolean).join(', '); };
  const stacked = (l: string[]): Cell => (l.length ? l.map((text, i) => ({ text, br: i > 0 })) : null);
  /** Entries with their place, which is all Proxmox knows them by. */
  const placed = (l: any[]) => { const k = keysOf(l.map((e) => (typeof e === 'string' ? e : JSON.stringify(e)))); return l.map((e, i) => ({ e, i, k: k[i] })); };
  /** Why the user can't change these. */
  const no = $derived(need('SDN.Allocate', '/sdn/route-maps'));
  const noList = $derived(need('SDN.Allocate', '/sdn/prefix-lists'));
</script>

<Page title="Route maps & prefix lists" advanced sub="Which routes EVPN controllers and fabrics accept, refuse or change."
  buttons={[{ label: '+ Prefix list', run: addPrefixList, no: noList }, { label: '+ Route map', run: () => routeMapForm(entries), no, look: 'main' }]}>
  <SdnChanges />
  {#if !sdn.loaded}{#if !sdn.failed}<CustomTile title="Route maps" loading />{/if}
  {:else}
    {#each maps as m (m.id)}<ListTile title={m.id} sub={`Used by ${usedBy(m.id) || 'nothing'}. Tried from the top; a route that fits no entry is refused.`} rows={m.entries} key={(e) => String(e.order)} fixed pick={false}
      buttons={[{ label: `+ Entry in ${m.id}`, run: () => routeMapForm(entries, undefined, m.id), no }]} cols={[
        { label: 'Order', get: (e0) => [next(e0).order, waits(e0)] },
        { label: 'Does', get: (e0) => (next(e0).action === 'deny' ? { dot: 'b', text: 'Refuse' } : { dot: '', text: 'Take' }) },
        { label: 'When', get: (e0) => stacked(lines(MATCH, next(e0).match)) ?? 'any route' },
        { label: 'Changes', get: (e0) => stacked(lines(SET, next(e0).set)) ?? 'nothing' },
        { label: 'Then', get: (e0) => after(next(e0)) || 'stops' },
      ]} acts={(e0) => stateOf(e0) !== 'deleted' && { no, label: `entry ${next(e0).order} of ${m.id}`, edit: () => routeMapForm(entries, e0), del: () => delRouteMapEntry(next(e0)) }} />
    {:else}<NoticeTile title="No route maps{need('SDN.Audit|SDN.Allocate', '/sdn/route-maps') ? ' that you can see' : ''}" text="Without one, every route is exchanged. They need Proxmox VE 9.2 or newer." />{/each}
    {#each sdn.lists.prefixLists as p0 (p0.id)}{@const p = next(p0)}{@const gone = stateOf(p0) === 'deleted'}
      <ListTile title="Prefix list {p0.id}" chip={waits(p0)} sub={`Used by ${listUsedBy(p0.id) || 'nothing'}. The first entry that fits decides; anything else is left out.`}
        rows={placed([p.entries ?? []].flat())} key={(x) => x.k} fixed pick={false} buttons={[!gone && { label: `+ Entry in ${p0.id}`, run: () => prefixEntryForm(p0), no: noList }, !gone && { label: 'Delete list…', run: () => delPrefixList(p), no: noList }]}
        cols={[{ label: 'Networks', get: (x) => ({ dot: parseProps(x.e).action === 'deny' ? 'b' : '', text: prefixText(x.e) }) }]}
        delMany={false} many={gone ? [] : [{ label: 'Delete', look: 'bad', no: () => noList, all: (l) => delPrefixEntry(p0, ...l.map((x) => x.i)) }]}
        acts={(x) => !gone && { no: noList, label: `entry ${x.i + 1} of ${p0.id}`, edit: () => prefixEntryForm(p0, x.i), del: () => delPrefixEntry(p0, x.i) }} empty={{ title: 'Empty' }} />
    {:else}<NoticeTile title="No prefix lists{need('SDN.Audit|SDN.Allocate', '/sdn/prefix-lists') ? ' that you can see' : ''}" text="A prefix list names a set of networks, to use in route maps and fabrics." />{/each}
  {/if}
</Page>
