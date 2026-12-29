<script lang="ts">
  // Pools (groups of guests and storage, for permissions) and tags.
  import { Page, ListTile, joined } from '../../tiles';
  import { need, needSome, unread } from '../../../lib/rights.svelte';
  import { delPool, removeTag } from '../../../lib/editors';
  import { addTag } from '../../../lib/creators';
  import { addPool, editPool } from '../../../lib/userforms';
  import { editTagColor } from '../../../lib/clusteroptionforms';
  import { readable, readColors, tagList } from '../../../lib/clusteroptions';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { guests } from '../../../lib/cluster.svelte';

  let pools = $state<any[] | null>(null);
  let acl = $state<any[]>([]);
  let dc = $state<any>(null);
  const colors = $derived(readColors(dc?.['tag-style']));
  const tags = $derived.by(() => {
    const m = new Map<string, number>();
    for (const g of guests()) for (const t of String(g.tags ?? '').split(/[;, ]/).filter(Boolean)) m.set(t, (m.get(t) ?? 0) + 1);
    // tags with a color or a rule of their own are listed even if no guest has them now
    for (const t of [...Object.keys(colors), ...tagList(dc?.['registered-tags'])]) if (!m.has(t)) m.set(t, 0);
    return [...m].sort((a, b) => b[1] - a[1]);
  });
  const look = (t: string) => { const c = colors[t]; return c ? { bg: c.bg, fg: c.fg ?? readable(c.bg) } : { bg: 'var(--vm-bg)' }; };
  const whoIn = (p: any) => acl.filter((x) => x.path === '/pool/' + p.poolid || (x.propagate !== 0 && ('/pool/' + p.poolid).startsWith(x.path + '/') && x.path.startsWith('/pool/')));

  async function load() {
    const [list, a, o] = await Promise.all([kept<any[]>('/pools'), kept<any[]>('/access/acl'), kept<any>('/cluster/options')]);
    acl = a ?? []; dc = o;
    pools = await Promise.all((list ?? []).sort((x, y) => x.poolid.localeCompare(y.poolid)).map(async (p) => ({ ...p, members: (await kept<any[]>(`/pools?poolid=${encodeURIComponent(p.poolid)}`))?.[0]?.members ?? [] })));
  }
  $effect(() => live(load));
</script>

<Page title="Pools & tags" sub="Pools group guests and storage for permissions. Tags are colored labels for finding and filtering."
  buttons={[{ label: '+ Tag', run: () => addTag(), no: need('Sys.Modify', '/') }, { label: '+ Pool', run: () => addPool(), no: needSome('Pool.Allocate'), look: 'main' }]}>
  <ListTile title="Pools" what="the pools" path="/pools" rows={pools} key={(p) => p.poolid} sort="given" indent={(p) => p.poolid.split('/').length - 1} cols={[
    { label: 'Pool', get: (p) => [{ text: p.poolid.split('/').pop(), strong: true }, p.comment && { small: p.comment, br: true }] },
    { label: 'Guests', get: (p) => joined(p.members.filter((m: any) => m.type !== 'storage').map((m: any) => ({ obj: { vmid: m.vmid }, text: m.name }))) },
    { label: 'Storage', get: (p) => [...new Set(p.members.filter((m: any) => m.type === 'storage').map((m: any) => m.storage))].join(', ') },
    { label: 'Who can use it', get: (p) => whoIn(p).map((x) => `${x.ugid} (${x.roleid})`).join(', ') || (need('Permissions.Modify', `/pool/${p.poolid}`) ? '—' : unread('/access/acl') ? "couldn't be read" : 'admins only') },
  ]} acts={(p) => ({ no: need('Pool.Allocate', `/pool/${p.poolid}`), label: p.poolid, extra: p.poolid.split('/').length < 3 ? [['+', 'Add a pool in it', () => addPool(p.poolid)]] : [], edit: () => editPool(p), del: () => delPool(p) })}
    empty={{ title: `No pools${need('Pool.Audit', '/pool') ? ' that you can see' : ''}`, text: 'You only need one to give someone access to some guests but not others.' }} />
  <ListTile title="Tags" rows={pools && tags} key={([t]) => t} pick={false} sort={[1, -1]} cols={[
    { label: 'Tag', get: ([t]) => ({ chip: t, ...look(t) }) },
    { label: 'On', get: ([, n]) => `${n} guest${n === 1 ? '' : 's'}`, sort: ([, n]) => n },
  ]} acts={([t, n]) => ({ no: need('Sys.Modify', '/'), label: t, extra: dc ? [['◐', 'Color', () => editTagColor(dc, t)]] : [], del: n ? () => removeTag(t) : undefined })}
    empty={{ title: `No guest ${need('VM.Audit', '/vms') ? 'that you can see ' : ''}has a tag yet` }} />
</Page>
