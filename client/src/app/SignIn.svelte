<script lang="ts">
  // Easyvisor's own sign-in, through Proxmox's login (POST /access/ticket),
  // with a second step for an authenticator, security key, Yubico or recovery code.
  // An OpenID realm signs in on its provider's page and comes back here (lib/openid.ts).
  import { onMount } from 'svelte';
  import Modal from './Modal.svelte';
  import { signIn, finishTfa, opt, currentTicket, ticketUser, type TfaChallenge } from '../lib/api';
  import { finishOpenId, returned, startOpenId } from '../lib/openid';
  import { keepRoute, route } from './router.svelte';
  import { languageOptions } from '../lib/chooselanguage';
  import { ownLanguage, setLanguage } from '../lib/langpick';
  import { keyAnswer, keyGetOptions } from '../lib/access';
  import { inApp, showServers } from '../lib/inapp';
  import { ICONS } from '../lib/appicon.svelte';

  type Way = 'totp' | 'webauthn' | 'yubico' | 'recovery';
  const WAYS: [Way, string][] = [['totp', 'an authenticator code'], ...(inApp ? [] : [['webauthn', 'a security key']] as [Way, string][]), ['yubico', 'a Yubico code'], ['recovery', 'a recovery key']];

  let { onDone, message = '' }: { onDone: () => void; message?: string } = $props();

  // An OpenID user name can hold an @ of its own: the realm is what follows the last one.
  const last = localStorage.getItem('ev_lastuser');
  const at = last?.lastIndexOf('@') ?? -1;
  let user = $state(last && at > 0 ? last.slice(0, at) : last ?? '');
  let password = $state('');
  let realm = $state(returned()?.realm || (last && at > 0 ? last.slice(at + 1) : 'pam'));
  type Realm = { realm: string; type?: string; comment?: string; default?: number };
  let realms = $state<Realm[]>([{ realm: 'pam', comment: 'Linux PAM' }, { realm: 'pve', comment: 'Proxmox VE' }]);
  let code = $state('');
  let tfa = $state<TfaChallenge | null>(null);
  let way = $state<Way>('totp');
  let misses = $state(0);
  const openid = $derived(realms.find((r) => r.realm === realm)?.type === 'openid');
  let error = $state('');
  let busy = $state(false);
  let leaving = $state(false);

  onMount(() => {
    const first = !last && !returned();
    opt<Realm[]>('/access/domains').then((d) => {
      if (!d?.length) return;
      realms = d;
      if (first && realm === 'pam') realm = d.find((r) => r.default)?.realm ?? realm;
    });
    if (returned()) back();
  });

  /** Back from the provider's page. */
  async function back() {
    busy = true;
    try {
      const r = await finishOpenId();
      if (r.ok) {
        localStorage.setItem('ev_lastuser', ticketUser(currentTicket() ?? ''));
        return onDone();
      }
      if ('error' in r) error = r.error;
    } catch {
      error = 'Could not reach the server.';
    }
    busy = false;
  }

  async function submit() {
    if (busy) return;
    error = '';
    busy = true;
    try {
      if (!tfa) {
        if (openid) {
          keepRoute();
          const problem = await startOpenId(realm, route.path);
          if (problem === null) leaving = true;
          else error = problem;
          return;
        }
        if (!user || !password) return void (error = 'Enter your user name and password.');
        const r = await signIn(user.trim(), password, realm);
        password = '';
        if (r.ok) return finish();
        if ('tfa' in r) {
          const first = WAYS.find(([w]) => r.tfa[w]);
          if (!first) return void (error = "This account's second step is a security key, which the app can't use yet. Add an authenticator app to the account to sign in here.");
          tfa = r.tfa;
          way = first[0];
        } else error = r.error;
      } else {
        let answer = code.trim();
        if (way === 'webauthn') {
          const { text, options } = keyGetOptions(tfa.webauthn);
          const c = await navigator.credentials?.get(options).catch(() => null);
          if (!c) return void (error = 'The browser got no answer from a key. Keys only work over HTTPS, at the address they were made for.');
          answer = keyAnswer(c as PublicKeyCredential, text);
        }
        if (!answer) return void (error = 'Enter the code.');
        const r = await finishTfa(tfa.user, tfa.ticket, way, answer);
        code = '';
        if (r.ok) return finish();
        misses++;
        error = ('error' in r ? r.error : 'Sign-in failed.') + (way === 'totp' && misses > 2 ? ' Proxmox turns the authenticator off after 8 wrong codes.' : '');
      }
    } catch {
      error = 'Could not reach the server.';
    } finally {
      busy = leaving;
    }
  }

  function finish() {
    localStorage.setItem('ev_lastuser', user.includes('@') ? user : `${user}@${realm}`);
    onDone();
  }
</script>

<!-- the browser's Back button can bring this page back as it was left -->
<svelte:window onpageshow={(e) => { if (e.persisted) busy = leaving = false; }} />
<Modal title="Sign in to Easyvisor" picture={ICONS.first} sub={message || `Uses your Proxmox VE account on ${location.hostname}.`} size="s" step={!!tfa} cover locked onclose={() => {}} onsubmit={submit} {error}>
  {#if !tfa}
    <label class="d-fld">Realm<select bind:value={realm}>{#each realms as r (r.realm)}<option value={r.realm}>{r.comment || r.realm} ({r.realm})</option>{/each}</select></label>
    {#if openid && inApp}<p class="d-mute gap">The app can't sign in through this realm yet. Choose another one.</p>
    {:else if openid}<p class="d-mute gap">You sign in on this realm's own page, then come back here.</p>
    {:else}<label class="d-fld">User name<input data-focus={user ? undefined : true} bind:value={user} autocomplete="username" placeholder="root" /></label>
    <label class="d-fld">Password<input data-focus={user ? true : undefined} type="password" bind:value={password} autocomplete="current-password" /></label>{/if}
    <label class="d-fld">Language<select value={ownLanguage()} onchange={(e) => setLanguage(e.currentTarget.value)}>{#each languageOptions() as [l, name] (l)}<option value={l}>{name}</option>{/each}</select></label>
  {:else}
    {#if way === 'webauthn'}<p>Choose Verify, then touch your security key.</p>
    {:else}<label class="d-fld">{way === 'recovery' ? 'Recovery key' : way === 'yubico' ? 'Touch your Yubico key' : 'Code from your authenticator app'}<input bind:value={code} autocomplete="one-time-code" inputmode={way === 'totp' ? 'numeric' : 'text'} /></label>{/if}
    {#each WAYS.filter(([w]) => w !== way && tfa?.[w]) as [w, l] (w)}<button type="button" class="d-lnk other" onclick={() => { way = w; code = ''; error = ''; }}>Use {l} instead</button>{/each}
  {/if}
  {#snippet left()}{#if inApp}<button type="button" class="d-lnk" onclick={showServers}>Choose another server</button>{/if}{/snippet}
  {#snippet actions()}<button class="btn" type="submit" data-focus={way === 'webauthn' && tfa ? true : undefined} disabled={busy || (openid && inApp)}>{leaving ? 'Opening the sign-in page…' : busy ? 'Signing in…' : tfa ? 'Verify' : openid ? 'Continue' : 'Sign in'}</button>{/snippet}
</Modal>

<style>
  .gap { margin: 12px 0; }
  .other { display: block; margin-top: 10px; font-size: var(--fs-sm); }
</style>
