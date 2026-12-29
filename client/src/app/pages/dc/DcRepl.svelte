<script lang="ts">
  // Replication jobs (copies of local ZFS disks to other nodes).
  import { need, needSome, unread } from '../../../lib/rights.svelte';
  import { Page, type Empty } from '../../tiles';
  import ReplJobs from '../../ReplJobs.svelte';
  import { addReplication, replJobs } from '../../../lib/replforms';
  import { kept } from '../../../lib/api';
  import { live } from '../../../lib/guest.svelte';
  import { isShared } from '../../../lib/storageview';

  let jobs = $state<any[] | null>(null);
  let stor = $state<any[]>([]);
  $effect(() => live(async () => {
    const [j, s] = await Promise.all([replJobs(), kept<any[]>('/storage')]);
    jobs = j; stor = s ?? [];
  }));
  const zfs = $derived(stor.filter((x) => x.type === 'zfspool'));
  const shared = $derived(stor.filter(isShared).map((x) => x.storage));
  const some = $derived(need('VM.Audit', '/vms') || need('Datastore.Audit', '/storage') ? ' that you can see' : '');
  const none = $derived.by((): Empty => zfs.length ? { title: `No replication jobs${some}`, text: `${zfs.length} ZFS storage${zfs.length > 1 ? 's' : ''} (${zfs.map((x) => x.storage).join(', ')}) can use replication: it copies a guest's disks to another node every few minutes, so it can start there if its node fails.` }
    : some ? { title: `No replication jobs${some}`, text: 'You only see the jobs of guests, and the storage, that you have a right to.' }
    : !stor.length && unread('/storage') ? { title: 'No replication jobs' }
    : { title: 'Not needed on this cluster', text: `Replication copies disks on local ZFS between nodes. There's no ZFS storage here${shared.length ? `, and guests on shared storage (${shared.join(', ')}) can already run on every node` : ''}.` });
</script>

<Page title="Replication" advanced sub="Copies of guests' disks that are kept on another node." buttons={[{ label: '+ Replication', run: () => addReplication(), no: needSome('VM.Replicate'), look: 'main' }]}>
  <ReplJobs {jobs} empty={none} />
</Page>
