// Helpers shared by the Datacenter pages.
import { allGuests, awake } from '../../../lib/cluster.svelte';

/** A node to ask cluster-wide questions through. */
export const anyNode = () => awake()[0] as string | undefined;
/** The nodes to ask for what each knows only of itself. */
export const onlineNodes = awake;
/** "jellyfin" for a VMID, or the ID itself if it's gone. */
export const guestName = (id: string | number) => allGuests().find((g) => String(g.vmid) === String(id))?.name ?? String(id);
