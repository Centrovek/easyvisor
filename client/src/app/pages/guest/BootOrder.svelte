<script lang="ts">
  // The devices a VM tries to boot from, in order. Changes are kept here until
  // they are saved together.
  import { ListTile } from '../../tiles';
  import { need } from '../../../lib/rights.svelte';
  import { plain } from '../../../lib/rights';
  import { putCfg, type G } from '../../../lib/editors';
  import { bootable, readBoot, buildBoot } from '../../../lib/guestoptions';
  import { parse, prop } from '../../../lib/devices';

  let { g, cfg }: { g: G; cfg: any } = $props();
  type Item = { k: string; on: boolean };
  let items = $state<Item[] | null>(null);
  let digest = '';
  let busy = $state(false);
  let err = $state('');

  const now = $derived(readBoot(cfg));
  function what(k: string) {
    const v = String(cfg[k] ?? ''), p = parse(v), id = prop(p, '') || prop(p, 'host') || prop(p, 'mapping');
    if (/^net/.test(k)) return `network, ${prop(p, 'bridge') || 'no bridge'}`;
    if (/^usb/.test(k)) return `USB ${id}`;
    if (/^hostpci/.test(k)) return `PCI ${id}`;
    if (/media=cdrom/.test(v)) return id === 'none' ? 'empty CD/DVD drive' : `CD/DVD, ${id.split('/').pop()}`;
    return `disk${prop(p, 'size') ? ', ' + prop(p, 'size') : ''}`;
  }
  const saved = $derived<Item[]>([...now.map((k) => ({ k, on: true })), ...bootable(cfg).filter((k) => !now.includes(k)).map((k) => ({ k, on: false }))]);
  const list = $derived(items ?? saved);
  const no = $derived(busy ? 'Saving…' : need('VM.Config.Disk', `/vms/${g.vmid}`));
  /** Starts from what is saved; the digest makes Proxmox refuse to overwrite someone else's change. */
  function change(to: Item[]) { if (!items) digest = cfg.digest ?? ''; items = to; err = ''; }
  function move(x: Item, by: number) {
    const a = [...list], i = a.findIndex((y) => y.k === x.k);
    [a[i], a[i + by]] = [a[i + by], a[i]];
    change(a);
  }
  const toggle = (x: Item) => change(list.map((y) => (y.k === x.k ? { ...y, on: !y.on } : y)));
  async function save() {
    if (!items || busy) return;
    const order = items.filter((x) => x.on).map((x) => x.k);
    if (!order.length) { err = 'Keep at least one device, or the VM has nothing to boot from.'; return; }
    if (order.join() === now.join()) { items = null; return; }
    busy = true; err = '';
    try { await putCfg(g, { boot: buildBoot(order), ...(digest ? { digest } : {}) }); items = null; }
    catch (e) { err = plain(e); }
    finally { busy = false; }
  }
</script>

<ListTile title="Boot devices" sub="Tried in this order when the VM starts. Move them, or leave one out." rows={list} key={(x) => x.k} fixed pick={false} summary="" move={move} moveNo={no} off={(x) => !x.on} cols={[
  { label: 'Device', get: (x) => ({ text: x.k, strong: true }) },
  { label: 'What', get: (x) => what(x.k) },
  { label: 'Boots from it', get: (x) => (x.on ? 'yes' : 'no') },
]} acts={(x) => ({ no, label: x.k, extra: [[x.on ? '⏸' : '▶', x.on ? "Don't boot from it" : 'Boot from it', () => toggle(x)]] })}
  buttons={items ? [{ label: 'Cancel', run: () => (items = null), off: busy }, { label: busy ? 'Saving…' : 'Save order', run: save, off: busy, look: 'main' }] : []}
  empty={{ title: 'Nothing to boot from yet', text: 'Add a disk or CD/DVD drive on its Hardware page.' }} foot={[items && !err && 'Not saved yet.', err && { text: err, tone: 'bad' }]} />
