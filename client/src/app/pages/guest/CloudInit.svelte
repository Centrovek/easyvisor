<script lang="ts">
  // What Cloud-Init sets up inside a VM at its first start. Shown on the
  // Hardware page of VMs that have a Cloud-Init drive.
  import { FactsTile } from '../../tiles';
  import { need } from '../../../lib/rights.svelte';
  import { act, type G } from '../../../lib/editors';
  import { editCloudInit, editCiAddress, updateCiDrive } from '../../../lib/optionforms';
  import { keyNames, readIp } from '../../../lib/guestoptions';

  // `changed`: settings the drive doesn't have yet, as Proxmox reports them
  let { g, cfg, running, changed }: { g: G; cfg: any; running: boolean; changed: string[] } = $props();
  const keys = $derived(keyNames(cfg.sshkeys));
  const nets = $derived(Object.keys(cfg).filter((k) => /^net\d+$/.test(k)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
  const NAMES: Record<string, string> = { dhcp: 'DHCP', auto: 'SLAAC' };
  function address(net: string) {
    const v = readIp(cfg['ipconfig' + net.slice(3)]);
    const one = (label: string, mode: string, ip: string, gw: string) => (mode === 'none' ? '' : `${label} ${NAMES[mode] ?? ip + (gw ? ' via ' + gw : '')}`);
    return [one('IPv4', v.mode4, v.ip, v.gw), one('IPv6', v.mode6, v.ip6, v.gw6)].filter(Boolean).join(' · ');
  }
  const no = $derived(need('VM.Config.Cloudinit|VM.Config.Network', `/vms/${g.vmid}`));
  let busy = $state(false);
  async function update() {
    busy = true;
    try { await act('Update the Cloud-Init drive', () => updateCiDrive(g), false); } finally { busy = false; }
  }
</script>

<FactsTile title="First start setup (Cloud-Init)" facts={[
  { label: 'User', val: cfg.ciuser, def: "the image's own user" },
  { label: 'Password', val: cfg.cipassword ? 'set' : 'none' },
  { label: 'SSH keys', val: keys.join(', '), def: 'none' },
  { label: 'DNS', val: (cfg.nameserver || cfg.searchdomain) && `${cfg.nameserver ?? 'from the node'}${cfg.searchdomain ? ' · ' + cfg.searchdomain : ''}`, def: 'from the node' },
  { label: 'Install updates', val: cfg.ciupgrade === 0 ? 'no' : 'yes, at the first start' },
  ...nets.map((n) => ({ label: `Address of ${n}`, val: address(n) || 'none', acts: { no, edit: () => editCiAddress(g, cfg, n) } })),
  cfg.cicustom && { label: 'Own files', val: cfg.cicustom },
]} buttons={[{ label: 'Edit setup', run: () => editCloudInit(g, cfg), no }, { label: busy ? 'Updating…' : 'Update drive', run: update, no, off: busy }]}
  foot={[!!changed.length && { tone: 'warn', text: running ? "The drive doesn't have your latest changes yet. Update it, then restart the VM." : "The drive doesn't have your latest changes yet; it gets them when the VM starts." }]} />
