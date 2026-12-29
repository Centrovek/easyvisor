<script lang="ts">
  // A guest's replication: its jobs, or why it isn't needed (disks on shared storage).
  import { need } from '../../../lib/rights.svelte';
  import { Page } from '../../tiles';
  import { kept } from '../../../lib/api';
  import { guestOf, base, kv, kindName, live, type Kind } from '../../../lib/guest.svelte';
  import ReplJobs from '../../ReplJobs.svelte';
  import { addReplication, replJobs } from '../../../lib/replforms';

  let { kind, vmid }: { kind: Kind; vmid: string } = $props();
  let jobs = $state<any[] | null>(null);
  let allShared = $state(false);
  /** Its disks or the storage couldn't be read. */
  let unsure = $state(false);
  /** Storage of its disks that the user may not see. */
  let hidden = $state<string[]>([]);

  async function load() {
    const gg = guestOf(kind, vmid);
    if (!gg) return;
    const [r, cfg, stor] = await Promise.all([replJobs(vmid), kept<any>(base(kind, gg) + '/config'), kept<any[]>('/storage')]);
    jobs = r; unsure = !cfg || !stor;
    if (unsure) return;
    const shared = new Set((stor ?? []).filter((x) => x.shared || ['rbd', 'cephfs', 'nfs', 'cifs', 'iscsi', 'pbs'].includes(x.type)).map((x) => x.storage));
    const disks = Object.entries(cfg ?? {}).filter(([k, v]) => /^(scsi|virtio|sata|ide|efidisk|tpmstate|mp)\d+$|^rootfs$/.test(k) && !/media=cdrom/.test(String(v)));
    const on = [...new Set(disks.map(([, v]) => String(kv(v)._)).filter((v) => v.includes(':')).map((v) => v.split(':')[0]))];
    hidden = on.filter((s) => !(stor ?? []).some((x) => x.storage === s));
    allShared = !hidden.length && disks.every(([, v]) => shared.has(String(kv(v)._).split(':')[0]));
  }
  $effect(() => live(load));
</script>

<Page title="Replication" guest={{ kind, vmid }} buttons={[!!jobs && (!!jobs.length || !allShared) && { label: '+ Replication', run: () => addReplication(vmid), no: need('VM.Replicate', `/vms/${vmid}`), look: 'main' }]}>
  <ReplJobs {jobs} guest empty={unsure ? { title: 'No replication', text: `Couldn't read what kind of storage this ${kindName(kind)} uses, so it's unknown whether replication would help.` } : allShared ? { title: `Not needed for this ${kindName(kind)}`, text: 'Replication copies disks on local ZFS to another node. Its disks are on shared storage, so every node can already run it.' }
    : hidden.length ? { title: 'No replication', text: `You may not see ${hidden.join(', ')}, where its disks are, so it's unknown whether replication would help. It only works for disks on local ZFS.` }
    : { title: 'No replication', text: `This ${kindName(kind)} has disks on local storage. If they're on ZFS, replication can keep a copy on another node.` }} />
</Page>
