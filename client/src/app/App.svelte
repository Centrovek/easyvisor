<script lang="ts">
  // The Easyvisor app shell: top bar, side menu, the page for the current
  // route, the shared confirmation dialog, and the sign-in box when there's no
  // valid login.
  import { onDestroy } from 'svelte';
  import TopBar from './TopBar.svelte';
  import SideNav from './SideNav.svelte';
  import Dialog from './Dialog.svelte';
  import BatchDialog from './BatchDialog.svelte';
  import FormDialog from './FormDialog.svelte';
  import StorageWizard from './StorageWizard.svelte';
  import LogDialog from './LogDialog.svelte';
  import MigrateDialog from './MigrateDialog.svelte';
  import FileRestoreDialog from './FileRestoreDialog.svelte';
  import SignIn from './SignIn.svelte';
  import RiskDialog from './RiskDialog.svelte';
  import TfaDialog from './TfaDialog.svelte';
  import RoleDialog from './RoleDialog.svelte';
  import { NoticeTile, Page } from './tiles';
  import Dashboard from './pages/Dashboard.svelte';
  import MyPage from './pages/MyPage.svelte';
  import Appearance from './pages/Appearance.svelte';
  import ThemeEditor from './pages/ThemeEditor.svelte';
  import DcScripts from './pages/dc/DcScripts.svelte';
  import DcScript from './pages/dc/DcScript.svelte';
  import DcScriptSetup from './pages/dc/DcScriptSetup.svelte';
  import DcTrust from './pages/dc/DcTrust.svelte';
  import DcTiles from './pages/dc/DcTiles.svelte';
  import DcOptions from './pages/dc/DcOptions.svelte';
  import DcCpu from './pages/dc/DcCpu.svelte';
  import DcRoutes from './pages/dc/DcRoutes.svelte';
  import DcMetrics from './pages/dc/DcMetrics.svelte';
  import DcRepl from './pages/dc/DcRepl.svelte';
  import Tasks from './pages/Tasks.svelte';
  import NodeOverview from './pages/NodeOverview.svelte';
  import NodeGuests from './pages/NodeGuests.svelte';
  import DcUpdates from './pages/dc/DcUpdates.svelte';
  import DcHa from './pages/dc/DcHa.svelte';
  import DcStorage from './pages/dc/DcStorage.svelte';
  import StorageDetail from './pages/dc/StorageDetail.svelte';
  import DcCeph from './pages/dc/DcCeph.svelte';
  import DcBackups from './pages/dc/DcBackups.svelte';
  import DcSdn from './pages/dc/DcSdn.svelte';
  import DcVnet from './pages/dc/DcVnet.svelte';
  import DcFabrics from './pages/dc/DcFabrics.svelte';
  import DcIpam from './pages/dc/DcIpam.svelte';
  import DcPools from './pages/dc/DcPools.svelte';
  import DcMappings from './pages/dc/DcMappings.svelte';
  import DcUsers from './pages/dc/DcUsers.svelte';
  import DcFirewall from './pages/dc/DcFirewall.svelte';
  import DcCerts from './pages/dc/DcCerts.svelte';
  import DcNotify from './pages/dc/DcNotify.svelte';
  import NodeShells from './pages/node/NodeShells.svelte';
  import NodeStorage from './pages/node/NodeStorage.svelte';
  import NodeDisks from './pages/node/NodeDisks.svelte';
  import NodeNetwork from './pages/node/NodeNetwork.svelte';
  import NodeSystem from './pages/node/NodeSystem.svelte';
  import NodeFirewall from './pages/node/NodeFirewall.svelte';
  import NodeCeph from './pages/node/NodeCeph.svelte';
  import NodeServices from './pages/node/NodeServices.svelte';
  import NodeUpdates from './pages/node/NodeUpdates.svelte';
  import NodeMaint from './pages/node/NodeMaint.svelte';
  import NodeLogs from './pages/node/NodeLogs.svelte';
  import NodeCerts from './pages/node/NodeCerts.svelte';
  import NodeOptions from './pages/node/NodeOptions.svelte';
  import NodeSupport from './pages/node/NodeSupport.svelte';
  import NodeRepos from './pages/node/NodeRepos.svelte';
  import NodeAccess from './pages/node/NodeAccess.svelte';
  import NodeSan from './pages/node/NodeSan.svelte';
  import DcSan from './pages/dc/DcSan.svelte';
  import DcRebuild from './pages/dc/DcRebuild.svelte';
  import RebuildNode from './pages/dc/RebuildNode.svelte';
  import DcCluster from './pages/dc/DcCluster.svelte';
  import GuestOverview from './pages/guest/GuestOverview.svelte';
  import GuestSnapshots from './pages/guest/GuestSnapshots.svelte';
  import GuestBackups from './pages/guest/GuestBackups.svelte';
  import GuestFirewall from './pages/guest/GuestFirewall.svelte';
  import GuestConfig from './pages/guest/GuestConfig.svelte';
  import CtRepair from './pages/guest/CtRepair.svelte';
  import VmReplication from './pages/guest/VmReplication.svelte';
  import VmMonitor from './pages/guest/VmMonitor.svelte';
  import GuestConsole from './pages/guest/GuestConsole.svelte';
  import Dock from './Dock.svelte';
  import BottomNav from './BottomNav.svelte';
  import { phone } from '../lib/phone.svelte';
  import { below } from '../lib/fit.svelte';
  import { route } from './router.svelte';
  import { cluster, startCluster } from '../lib/cluster.svelte';
  import { guestOf, kindName, type Kind } from '../lib/guest.svelte';
  import { startRights } from '../lib/rights.svelte';
  import { clusterLanguage } from '../lib/langpick';
  import { currentTicket, opt, onSignedOutDo, ticketUser } from '../lib/api';
  import { returned } from '../lib/openid';
  import { riskAccepted } from '../lib/risk';

  let { onClose }: { onClose?: () => void } = $props();

  // back from an OpenID provider, the sign-in box finishes first
  let signedIn = $state(!!currentTicket() && !returned());
  let expired = $state(false);
  let user = $state(currentTicket() ? ticketUser(currentTicket()!) : '');

  // Nothing is read or shown until this user has accepted the risk.
  let justAgreed = $state<string>();
  const agreed = $derived(justAgreed === user || riskAccepted(user) > 0);
  const ready = $derived(signedIn && agreed);

  // stops with the app: the extension opens and closes it on the same page
  onDestroy(onSignedOutDo(() => {
    // Several requests fail at once when a sign-in expires; only the first one counts.
    if (signedIn) expired = true;
    signedIn = false;
  }));

  $effect(() => {
    if (!ready) return;
    startCluster();
    startRights();
    // for people who chose no language themselves, the cluster's counts
    opt<{ language?: string }>('/cluster/options').then((o) => { if (o && clusterLanguage(o.language ?? '')) location.reload(); });
    opt('/version').then((v) => { if (v === null && !currentTicket()) signedIn = false; });
  });

  function done() {
    // another user than before the sign-in expired: what's on the page isn't theirs
    if (user && ticketUser(currentTicket() ?? '') !== user) return location.reload();
    signedIn = true;
    expired = false;
    user = ticketUser(currentTicket() ?? '');
  }

  // All tabs share one sign-in. When someone else signs in elsewhere, this
  // page would go on under the wrong name, with the old user's rights.
  function sameUser() {
    const now = ticketUser(currentTicket() ?? '');
    if (user && now && !now.startsWith('!tfa!') && now !== user) location.reload();
  }
  $effect(() => {
    const t = setInterval(sameUser, 5000);
    return () => clearInterval(t);
  });

  const p = $derived(route.path.split('/'));

  // A guest page needs its guest, and would wait for it forever. One that was
  // there can drop out of the list for a moment, while it moves for example.
  const guestPage = $derived((p[0] === 'vm' || p[0] === 'ct') && p[1] ? `${p[0]}/${p[1]}` : '');
  const absent = $derived(!!guestPage && cluster.loaded && !guestOf(p[0] as Kind, p[1]));
  let missing = $state(false);
  let seen = '';
  $effect(() => {
    if (!absent) { missing = false; if (cluster.loaded) seen = guestPage; return; }
    if (seen !== guestPage) { missing = true; return; }
    const t = setTimeout(() => (missing = true), 10000);
    return () => clearTimeout(t);
  });
</script>

<svelte:window onfocus={sameUser} />
<!-- on a phone the bar is wider than the screen, and would widen the risk notice with it -->
{#if !signedIn || agreed}<TopBar {user} {onClose} />{/if}
<div class="wrap">
  <SideNav />
  <main style="padding-bottom:{below() + 24}px">
    {#if ready}
      {#if p[0] === 'tasks'}<Tasks />
      {:else if p[0] === 'node' && p[1] && !p[2]}{#key p[1]}<NodeOverview node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'guests'}{#key p[1]}<NodeGuests node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'shells'}{#key p[1]}<NodeShells node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'storage'}{#key p[1]}<NodeStorage node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'disks'}{#key p[1]}<NodeDisks node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'net'}{#key p[1]}<NodeNetwork node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'system'}{#key p[1]}<NodeSystem node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'fw'}{#key p[1]}<NodeFirewall node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'ceph'}{#key p[1]}<NodeCeph node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'services'}{#key p[1]}<NodeServices node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'updates'}{#key p[1]}<NodeUpdates node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'maint'}{#key p[1]}<NodeMaint node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'logs'}{#key p[1]}<NodeLogs node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'certs'}{#key p[1]}<NodeCerts node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'options'}{#key p[1]}<NodeOptions node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'support'}{#key p[1]}<NodeSupport node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'repos'}{#key p[1]}<NodeRepos node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'access'}{#key p[1]}<NodeAccess node={p[1]} />{/key}
      {:else if p[0] === 'node' && p[2] === 'san'}{#key p[1]}<NodeSan node={p[1]} />{/key}
      {:else if p[0] === 'san'}<DcSan />
      {:else if p[0] === 'cluster'}<DcCluster />
      {:else if p[0] === 'rebuild'}{#key route.path}{#if p[1] && !p[2]}<RebuildNode node={p[1]} />{:else}<DcRebuild node={p[1] || undefined} mode={p[2] === 'remove' ? 'remove' : 'rebuild'} />{/if}{/key}
      {:else if guestPage && missing}<Page title="Not found"><NoticeTile kind="warn" title="Not found, or no access" text={`There is no ${kindName(p[0] as Kind)} ${p[1]} on this cluster, or you don't have the right to see it (VM.Audit).`} /></Page>
      {:else if (p[0] === 'vm' || p[0] === 'ct') && p[1]}
        {#key route.path}
          {#if !p[2]}<GuestOverview kind={p[0]} vmid={p[1]} />
          {:else if p[2] === 'snaps'}<GuestSnapshots kind={p[0]} vmid={p[1]} />
          {:else if p[2] === 'backups'}<GuestBackups kind={p[0]} vmid={p[1]} />
          {:else if p[2] === 'fw'}<GuestFirewall kind={p[0]} vmid={p[1]} />
          {:else if p[2] === 'opts' || p[2] === 'notes' || (p[0] === 'vm' && p[2] === 'hw') || (p[0] === 'ct' && (p[2] === 'res' || p[2] === 'net'))}<GuestConfig kind={p[0]} vmid={p[1]} page={p[2]} />
          {:else if p[0] === 'ct' && p[2] === 'repair'}<CtRepair vmid={p[1]} />
          {:else if p[0] === 'vm' && p[2] === 'monitor'}<VmMonitor vmid={p[1]} />
          {:else if p[2] === 'repl'}<VmReplication kind={p[0]} vmid={p[1]} />
          {:else if (p[0] === 'vm' && p[2] === 'console') || (p[0] === 'ct' && p[2] === 'shell')}<GuestConsole kind={p[0]} vmid={p[1]} />
          {:else}<Page title="Not found"><NoticeTile kind="warn" text={['There is no such page.', { text: 'Back to the dashboard', to: 'dash' }]} /></Page>{/if}
        {/key}
      {:else if p[0] === 'my' && p[1]}{#key p[1]}<MyPage id={p[1]} />{/key}
      {:else if p[0] === 'dash'}<Dashboard />
      {:else if p[0] === 'vms'}{#key 'vms'}<Dashboard kind="vm" />{/key}
      {:else if p[0] === 'scripts' && !p[1]}<DcScripts />
      {:else if p[0] === 'scripts' && p[1] === 'setup'}<DcScriptSetup />
      {:else if p[0] === 'scripts' && p[2]}{#key p[1] + p[2]}<DcScript kind={p[1]} slug={p[2]} />{/key}
      {:else if p[0] === 'trust' && !p[1]}<DcTrust />
      {:else if p[0] === 'tiles' && !p[1]}<DcTiles />
      {:else if p[0] === 'options' && !p[1]}<DcOptions />
      {:else if p[0] === 'cpu' && !p[1]}<DcCpu />
      {:else if p[0] === 'routes' && !p[1]}<DcRoutes />
      {:else if p[0] === 'metrics' && !p[1]}<DcMetrics />
      {:else if p[0] === 'repl' && !p[1]}<DcRepl />
      {:else if p[0] === 'appearance' && p[1]}{#key p[1]}<ThemeEditor id={p[1]} />{/key}
      {:else if p[0] === 'appearance'}<Appearance />
      {:else if p[0] === 'cts'}{#key 'cts'}<Dashboard kind="ct" />{/key}
      {:else if p[0] === 'updates' && !p[1]}<DcUpdates />
      {:else if p[0] === 'ha' && !p[1]}<DcHa />
      {:else if p[0] === 'storage' && !p[1]}<DcStorage />
      {:else if p[0] === 'storage'}{#key p[1]}<StorageDetail id={p[1]} tab={p[2] ?? ''} />{/key}
      {:else if p[0] === 'ceph' && !p[1]}<DcCeph />
      {:else if p[0] === 'backups' && !p[1]}<DcBackups />
      {:else if p[0] === 'sdn' && !p[1]}<DcSdn />
      {:else if p[0] === 'sdn'}{#key p[1]}<DcVnet id={p[1]} />{/key}
      {:else if p[0] === 'fabrics' && !p[1]}<DcFabrics />
      {:else if p[0] === 'ipam' && !p[1]}<DcIpam />
      {:else if p[0] === 'pools' && !p[1]}<DcPools />
      {:else if p[0] === 'mappings' && !p[1]}<DcMappings />
      {:else if p[0] === 'users' && !p[1]}<DcUsers />
      {:else if p[0] === 'firewall' && !p[1]}<DcFirewall />
      {:else if p[0] === 'certs' && !p[1]}<DcCerts />
      {:else if p[0] === 'notify' && !p[1]}<DcNotify />
      {:else}
        <Page title="Not found"><NoticeTile kind="warn" text={['There is no such page.', { text: 'Back to the dashboard', to: 'dash' }]} /></Page>
      {/if}
    {/if}
  </main>
</div>
{#if ready && phone.on}<BottomNav />{/if}
{#if ready}<Dock /><TfaDialog /><RoleDialog />{/if}
<Dialog />
<BatchDialog />
<FormDialog />
<StorageWizard />
<LogDialog />
<MigrateDialog />
<FileRestoreDialog />

{#if !signedIn}
  <SignIn onDone={done} message={expired ? 'Your sign-in expired. Sign in again.' : ''} />
{:else if !agreed}
  <RiskDialog {user} onDone={() => (justAgreed = user)} />
{/if}
