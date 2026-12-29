<script lang="ts">
  // Cluster options: the value in use for each, with changed ones marked.
  import { FactsTile, Page, type Fact } from '../../tiles';
  import { factState } from '../../tiles/cell';
  import { need } from '../../../lib/rights.svelte';
  import { CONSOLES, KEYS, LANGS, editGeneral, editGuestIds, editMigration, editNetwork, editTagRights, editTokenPolicy, nameOf } from '../../../lib/clusteroptionforms';
  import { keySettings } from '../../../lib/accessforms';
  import { crsText, FENCING, fencing } from '../../../lib/ha';
  import { kibToMib, parts, secToDays, tagList, tokenPolicy } from '../../../lib/clusteroptions';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';

  // without Sys.Audit, Proxmox answers with a few options only and doesn't say that the rest is left out
  let o = $state<any>(null);
  let failed = $state(false);
  let onlyChanged = $state(false);
  $effect(() => live(async () => { const r = await kept<any>('/cluster/options'); failed = !r; if (r) o = r; }));

  type Group = { name: string; edit: () => void; rows: Fact[] };
  const POLICY: Record<string, string> = { freeze: 'wait for the node', failover: 'start on another node', migrate: 'move away first', conditional: 'depends: restart or shutdown' };
  const RIGHTS: Record<string, string> = { none: 'no tags', list: 'only listed tags', existing: 'tags already in use', free: 'any tag' };
  const SHAPE: Record<string, string> = { full: 'full name', circle: 'circle', dense: 'small bars', none: 'hidden' };
  const KIND: Record<string, string> = { default: 'all', migration: 'migrations', move: 'moving disks', clone: 'clones', restore: 'restores' };
  const groups = $derived.by((): Group[] => {
    if (!o) return [];
    const mig = parts(o.migration, 'type'), rep = parts(o.replication, 'type'), ha = parts(o.ha), crs = parts(o.crs), nid = parts(o['next-id']), wa = parts(o.webauthn), bw = parts(o.bwlimit), tr = parts(o['user-tag-access']), ts = parts(o['tag-style']), tp = tokenPolicy(o['token-policy']);
    const plain = (x?: string) => (x === 'insecure' ? 'not encrypted' : x && 'encrypted');
    return [
      { name: 'General', edit: () => editGeneral(o), rows: [
        { label: 'Keyboard layout', help: 'Default for consoles', val: o.keyboard === 'en-us' ? undefined : o.keyboard && nameOf(KEYS, o.keyboard), def: 'English (US)' },
        { label: 'Language', help: "For people who haven't chosen one", val: o.language && nameOf(LANGS, o.language), def: "the browser's" },
        { label: 'Console viewer', help: 'On the standard page', val: o.console && nameOf(CONSOLES, o.console), def: 'chosen by Proxmox' },
        { label: 'Email from', help: 'Sender for notifications', val: o.email_from, def: 'root@$hostname' },
        { label: 'Login message', help: 'Shown on the login page', val: o['consent-text'] ? 'set' : undefined, def: 'none' }] },
      { name: 'Network', edit: () => editNetwork(o), rows: [
        { label: 'HTTP proxy', help: 'Used for updates and downloads', val: o.http_proxy && String(o.http_proxy).replace(/\/\/[^@/]*@/, '//…@'), def: 'none' },
        { label: 'MAC address prefix', val: o.mac_prefix, def: 'BC:24:11' },
        { label: 'Speed limits', help: 'For copies of disks and memory', val: Object.entries(bw).filter(([, v]) => +v).map(([k, v]) => `${KIND[k] ?? k} ${kibToMib(v)} MiB/s`).join(', '), def: 'none' }] },
      { name: 'Migration & HA', edit: () => editMigration(o), rows: [
        { label: 'Migration network', help: 'Which network moves guest memory', val: mig.network, def: 'same as cluster' },
        { label: 'Migration traffic', val: plain(mig.type), def: 'encrypted' },
        { label: 'Replication', help: 'Its own network and traffic', val: [rep.network, plain(rep.type)].filter(Boolean).join(', '), def: 'same as migration' },
        { label: 'Guests at once in a bulk action', help: 'Per node', val: o.max_workers, def: '4' },
        { label: 'When a node shuts down, HA guests', val: POLICY[ha.shutdown_policy] ?? ha.shutdown_policy, def: POLICY.conditional },
        { label: 'HA picks a node', val: crsText(crs), def: 'counts guests' },
        { label: 'A node cut off from the others', help: 'Hardware fencing can only be set up on a node', val: FENCING[fencing(o)!] ?? o.fencing, def: FENCING.watchdog }] },
      { name: 'New guests', edit: () => editGuestIds(o), rows: [
        { label: 'IDs', val: nid.lower || nid.upper ? `${nid.lower || 100} to ${nid.upper || 1000000}` : undefined, def: '100 to 1000000' },
        { label: 'IDs of deleted guests', val: nid.unique === '1' ? 'never used again' : undefined, def: 'can be used again' },
        { label: 'Other IDs', val: nid.enforce === '1' ? 'refused' : undefined, def: 'allowed' }] },
      { name: 'Tags', edit: () => editTagRights(o), rows: [
        { label: "Users who aren't admins may use", val: RIGHTS[tr['user-allow']], def: 'any tag' },
        { label: 'Tags they may use', val: tagList(tr['user-allow-list']).join(', '), def: 'no list' },
        { label: 'Only for admins', val: tagList(o['registered-tags']).join(', '), def: 'none' },
        { label: 'Look', help: "In the standard page's tree", val: SHAPE[ts.shape], def: 'circle' }] },
      { name: 'API tokens', edit: () => editTokenPolicy(o), rows: [
        { label: 'Work for at most', help: 'New and changed tokens', val: tp.max ? `${secToDays(tp.max)} days` : undefined, def: 'no limit' },
        { label: 'End date', val: tp.fill ? 'filled in when missing' : tp.expiry ? 'required' : undefined, def: 'optional' },
        { label: 'Moving the end date later', val: tp.noExtend ? (tp.extendOnNew ? 'only with a new secret' : 'refused') : undefined, def: 'allowed' },
        { label: 'All rights of their user', val: tp.privsep ? 'refused' : undefined, def: 'allowed' }] },
      { name: 'Security keys', edit: () => keySettings(), rows: [
        { label: 'Domain', help: 'Where security keys work', val: wa.id, def: 'not set' },
        { label: 'WebAuthn origin', val: wa.origin, def: 'any' }] },
    ];
  });
  /** Why most of them are left out of Proxmox's answer. */
  const why = $derived(need('Sys.Audit', '/'));
  const nChanged = $derived(groups.flatMap((g) => g.rows).filter((r) => factState(r).changed).length);
</script>

<Page title="Cluster options" toggles={why ? [] : [{ label: 'Changed only', on: onlyChanged, set: (x) => (onlyChanged = x) }]}
  sub={!why && o && (nChanged ? `${nChanged} setting${nChanged === 1 ? '' : 's'} changed from the default, marked with a blue edge.` : 'Everything is at its default.')}>
  {#if why}<FactsTile title="Cluster options" facts={null} what="the cluster options" {why} />
  {:else}
  {#if !o}<FactsTile title="Cluster options" facts={null} what="the cluster options" error={failed ? "Couldn't read the cluster options." : ''} />{/if}
  {#each groups as { name, edit, rows } (name)}
    {#if !onlyChanged || rows.some((r) => factState(r).changed)}<FactsTile title={name} facts={rows} {onlyChanged} onEdit={edit} no={need('Sys.Modify', '/')} />{/if}
  {/each}
  {/if}
</Page>
