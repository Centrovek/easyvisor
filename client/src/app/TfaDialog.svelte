<script lang="ts">
  // Someone's second factors: what they have, adding one, turning one off,
  // removing it. The authenticator secret, recovery keys and the password
  // typed here live only in this component and are cleared when it closes.
  import Modal from './Modal.svelte';
  import Secret from './Secret.svelte';
  import { plain } from '../lib/rights';
  import { untrack } from 'svelte';
  import { encode } from 'uqr';
  import { access } from '../lib/access.svelte';
  import { TFA_NAME, active, dropTfaDialog, isRoot, keyCreateOptions, keyCreated, props, realmOf, realmTfa, rpIdProblem, totpSecret, totpUri, type TfaEntry } from '../lib/access';
  import { allTfa, keySettings, me } from '../lib/accessforms';
  import { ask } from '../lib/confirm.svelte';
  import { form } from '../lib/form.svelte';
  import { get, opt, write } from '../lib/api';

  type Step = 'list' | 'totp' | 'webauthn' | 'yubico' | 'recovery' | 'keys';
  let step = $state<Step>('list');
  let entries = $state<TfaEntry[] | null>(null);
  let locked = $state<{ totp: boolean; until: number }>({ totp: false, until: 0 });
  let need = $state('');
  let rp = $state<Record<string, string>>({});
  let desc = $state('');
  let secret = $state('');
  let code = $state('');
  let password = $state('');
  let keys = $state<string[]>([]);
  let err = $state('');
  let busy = $state(false);

  const user = $derived(access.tfa);
  const own = $derived(user === me());
  // Proxmox asks everyone but root@pam for their own password again
  const askPw = $derived(!isRoot(me()));
  const readOnly = $derived(!!user && isRoot(user) && !isRoot(me()));
  const uri = $derived(secret && user ? totpUri(user, `Proxmox VE ${location.hostname}`, secret) : '');
  const qr = $derived.by(() => {
    if (!uri) return { size: 0, d: '' };
    const q = encode(uri, { ecc: 'M', border: 4 });
    return { size: q.size, d: q.data.flatMap((r, y) => r.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('') };
  });
  const has = $derived((t: string) => !!entries?.some((e) => e.type === t));
  const onlyRecovery = $derived(!!entries && active(entries).length > 0 && active(entries).every((e) => e.type === 'recovery'));
  const keyProblem = $derived(!window.isSecureContext || !navigator.credentials ? 'Security keys need HTTPS with a certificate this browser trusts.' : !rp.id ? 'First set the domain name that keys are for.' : rpIdProblem(rp.id, location.hostname) ?? '');

  function wipe() { secret = ''; code = ''; password = ''; desc = ''; keys = []; err = ''; }
  function close() { wipe(); step = 'list'; entries = null; access.tfa = null; }
  function to(s: Step) { wipe(); step = s; if (s === 'totp') secret = totpSecret(); }

  async function load() {
    const u = user;
    if (!u) return;
    const [mine, all, realms, opts, full] = await Promise.all([get<TfaEntry[]>(`/access/tfa/${encodeURIComponent(u)}`), allTfa(), opt<any[]>('/access/domains'), opt<any>('/cluster/options'), opt<any[]>('/access/users?full=1')]);
    if (access.tfa !== u) return;
    entries = mine ?? [];
    const row: any = { ...full?.find((x) => x.userid === u), ...all?.find((t) => t.userid === u) };
    locked = { totp: !!Number(row['totp-locked'] ?? 0) || row['totp-locked'] === true, until: Number(row['tfa-locked-until'] ?? 0) };
    need = realmTfa(realms?.find((r) => r.realm === realmOf(u))?.tfa);
    rp = props(opts?.webauthn);
  }
  $effect(() => { if (user) untrack(() => { wipe(); step = 'list'; entries = null; load().catch((e) => { err = plain(e); }); }); });
  // the domain may have just been set in the form on top of this
  $effect(() => { if (!form.spec) untrack(() => { if (user) setTimeout(() => load().catch(() => {}), 300); }); });

  const pw = (): Record<string, string> => (askPw ? { password } : {});
  const path = (id = '') => `/access/tfa/${encodeURIComponent(user!)}${id ? '/' + encodeURIComponent(id) : ''}`;
  async function run(f: () => Promise<unknown>) {
    if (busy) return;
    err = '';
    if (askPw && !password) return void (err = 'Enter your own password too.');
    busy = true;
    try { await f(); } catch (e) { err = plain(e); }
    busy = false;
  }
  const done = async () => { to('list'); await load(); };

  const addTotp = () => run(async () => {
    if (!/^\d{6}$/.test(code.trim())) throw new Error('Enter the 6 digits the app shows now.');
    await write('POST', path(), { type: 'totp', description: desc.trim() || 'Authenticator app', totp: uri, value: code.trim(), ...pw() });
    await done();
  });
  const addYubico = () => run(async () => {
    if (!/^[a-z0-9]{44}$/i.test(code.trim())) throw new Error('Touch the key so it types its code.');
    await write('POST', path(), { type: 'yubico', description: desc.trim() || 'Yubico key', value: code.trim(), ...pw() });
    await done();
  });
  const addKey = () => run(async () => {
    const description = desc.trim() || 'Security key';
    const r = await write<{ challenge: string }>('POST', path(), { type: 'webauthn', description, ...pw() });
    const { text, options } = keyCreateOptions(r.challenge);
    let made: Credential | null;
    try { made = await navigator.credentials.create(options); } catch (e) {
      throw new Error((e as Error).name === 'InvalidStateError' ? 'This key is already registered.' : `The browser didn't register a key: ${plain(e)}`);
    }
    if (!made) throw new Error('The browser didn’t register a key.');
    await write('POST', path(), { type: 'webauthn', description, challenge: text, value: keyCreated(made as PublicKeyCredential), ...pw() });
    await done();
  });
  const addRecovery = () => run(async () => {
    const r = await write<{ recovery: string[] }>('POST', path(), { type: 'recovery', ...pw() });
    to('keys');
    keys = r.recovery;
    await load();
  });

  const toggle = (e: TfaEntry) => run(async () => {
    const off = active([e]).length > 0;
    if (off && !(await ask(dropTfaDialog(user!, me(), e, entries ?? [], need, 'off')))) return;
    await write('PUT', path(e.id), { enable: off ? 0 : 1, ...pw() });
    password = '';
    await load();
  });
  // Only for root@pam. Proxmox takes a DELETE's parameters in the address, and
  // its web server writes addresses to its access log, so anyone else's
  // password would end up there.
  const drop = (e: TfaEntry) => run(async () => {
    if (!(await ask(dropTfaDialog(user!, me(), e, entries ?? [], need, 'remove')))) return;
    await write('DELETE', path(e.id));
    await load();
  });
  async function unlock() {
    err = '';
    if (!(await ask({ level: 'quick', title: `Unlock two-factor for ${user}?`, body: 'It was locked after too many wrong codes. If that wasn’t them, someone may know their password.', ok: 'Unlock' }))) return;
    try { await write('PUT', `/access/users/${encodeURIComponent(user!)}/unlock-tfa`); await load(); } catch (e) { err = plain(e); }
  }
  const isLocked = $derived(locked.totp || locked.until * 1000 > Date.now());
  const TITLES = $derived<Record<Step, string>>({ list: `Two-factor for ${user}`, totp: 'Add an authenticator app', webauthn: 'Add a security key', yubico: 'Add a Yubico key', recovery: 'Make recovery keys', keys: `Recovery keys for ${user}` });
  /** What the main button does in the steps that add something. */
  const MAIN = $derived<Partial<Record<Step, { label: string; go: () => void; ok?: boolean }>>>({ totp: { label: 'Add it', go: addTotp }, webauthn: { label: 'Register the key', go: addKey, ok: !keyProblem }, yubico: { label: 'Add it', go: addYubico }, recovery: { label: 'Make them', go: addRecovery } });
  const main = $derived(MAIN[step]);
</script>

{#snippet pwField()}{#if askPw}<label class="d-fld">Your own password<input type="password" bind:value={password} autocomplete="current-password" disabled={busy} /></label>{/if}{/snippet}

{#if user}
  <Modal title={TITLES[step]} onclose={close} onsubmit={() => { if (main && main.ok !== false) main.go(); }} locked={busy || step === 'keys'} guard={!!main} {step} error={err}>
      {#if step === 'list'}
        {#if entries === null}<p class="d-mute">{err ? '' : 'Loading…'}</p>
        {:else}
          {#if isLocked}<div class="note">Locked after too many wrong codes. <button type="button" class="btn g" onclick={unlock}>Unlock</button></div>{/if}
          {#if need}<p class="d-mute">The realm {realmOf(user)} requires a second factor{need === 'yubico' ? ' (a Yubico code)' : ''}.</p>{/if}
          {#each entries as e (e.id)}
            <div class="row"><span><b>{TFA_NAME[e.type] ?? e.type}</b>{#if e.description && e.description !== TFA_NAME[e.type]}{` · ${e.description}`}{/if}{#if !active([e]).length} <span class="chip">off</span>{/if}<small>{e.created ? 'added ' + new Date(e.created * 1000).toLocaleDateString() : ''}</small></span>
              {#if !readOnly}<span class="racts">{#if e.type !== 'recovery'}<button type="button" class="btn g" disabled={busy} onclick={() => toggle(e)}>{active([e]).length ? 'Turn off' : 'Turn on'}</button>{/if}
                {#if !askPw}<button type="button" class="btn g" disabled={busy} onclick={() => drop(e)}>Remove</button>{/if}</span>{/if}</div>
          {:else}<p>No second factor: {own ? 'you sign' : `${user} signs`} in with only a password.</p>{/each}
          {#if onlyRecovery}<div class="note">Only recovery keys are left. Each sign-in uses one up, and then there's no way in.</div>
          {:else if active(entries).length && !has('recovery')}<div class="note">Add recovery keys too, so a lost phone or key doesn't lock {own ? 'you' : 'them'} out.</div>{/if}
          {#if readOnly}<p class="d-mute">Only root@pam can change this account.</p>
          {:else}
            {#if askPw && entries.length}{@render pwField()}<small>Needed to turn one on or off. Only root@pam can remove one here: Proxmox would write anyone else's password to its access log.</small>{/if}
            <h3>Add</h3>
            <div class="add">
              <button type="button" class="btn g" onclick={() => to('totp')}>Authenticator app</button>
              <button type="button" class="btn g" onclick={() => to('webauthn')}>Security key</button>
              {#if need === 'yubico'}<button type="button" class="btn g" onclick={() => to('yubico')}>Yubico code</button>{/if}
              <button type="button" class="btn g" disabled={has('recovery') || !entries.length} title={has('recovery') ? 'Remove the old ones first' : !entries.length ? 'Add another second factor first' : ''} onclick={() => to('recovery')}>Recovery keys</button>
            </div>
          {/if}
        {/if}
      {:else if step === 'totp'}
        <p class="d-mute">Scan this with the app, then type the code it shows. {own ? '' : `${user} has to scan it, so do this together.`}</p>
        <!-- always black on white, whatever the theme: scanners need it -->
        <svg class="qr" viewBox="0 0 {qr.size} {qr.size}" role="img" aria-label="QR code for the authenticator app" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white" /><path d={qr.d} fill="black" /></svg>
        <details><summary>Can't scan it?</summary><code class="d-code secret">{secret}</code><small>Time-based, 6 digits, every 30 seconds.</small></details>
        <label class="d-fld">Name<input bind:value={desc} maxlength="255" placeholder="My phone" autocomplete="off" disabled={busy} /></label>
        <label class="d-fld">Code from the app<input bind:value={code} inputmode="numeric" autocomplete="one-time-code" disabled={busy} /></label>
        {@render pwField()}
      {:else if step === 'webauthn'}
        <p class="d-mute">A hardware key, or this device's fingerprint, face or PIN.</p>
        {#if keyProblem}<div class="note">{keyProblem}</div>{/if}
        <p><button type="button" class="d-lnk" onclick={() => keySettings()}>Where security keys work{rp.id ? `: ${rp.id}` : ''}</button></p>
        <label class="d-fld">Name<input bind:value={desc} maxlength="255" placeholder="Blue key" autocomplete="off" disabled={busy} /></label>
        {@render pwField()}
      {:else if step === 'yubico'}
        <label class="d-fld">Name<input bind:value={desc} maxlength="255" autocomplete="off" disabled={busy} /></label>
        <label class="d-fld">Click here, then touch the key<input bind:value={code} autocomplete="off" disabled={busy} /></label>
        {@render pwField()}
      {:else if step === 'recovery'}
        <p>Each one signs {own ? 'you' : user} in once, when the phone or key isn't at hand. They're shown one time only.</p>
        {@render pwField()}
      {:else}
        <p>Print them or put them in a password manager now. They aren't shown again, and this device doesn't keep them.</p>
        <Secret text={keys.map((k, i) => `${i}: ${k}`).join('\n')} />
      {/if}
      {#snippet actions()}
        {#if main}<button type="button" class="btn g" disabled={busy} onclick={() => to('list')}>Back</button><button type="submit" class="btn" disabled={busy || main.ok === false}>{busy ? 'Working…' : main.label}</button>
        {:else if step === 'keys'}<button type="button" class="btn" onclick={() => to('list')}>I've saved them</button>
        {:else}<button type="button" class="btn" disabled={busy} onclick={close}>Close</button>{/if}
      {/snippet}
  </Modal>
{/if}

<style>
  .row small { display: block; }
  .racts, .add { display: flex; gap: 6px; flex-wrap: wrap; }
  .row .btn { padding: 3px 10px; font-size: var(--fs-sm); }
  .qr { display: block; width: 210px; height: 210px; margin: 0 auto 10px; border-radius: var(--r-sm); }
  details { margin-bottom: 12px; }
  summary { cursor: pointer; color: var(--acc); font-size: var(--fs-sm); }
</style>
