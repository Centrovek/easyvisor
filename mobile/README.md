# Easyvisor on a phone

The Android app: a list of your Proxmox VE servers, and Easyvisor's own pages for the one you pick.
Nothing has to be installed on the nodes.

> **An untested alpha.** The app passed its automated test on an emulated phone against a stand-in for a Proxmox VE node.
> It has not been checked against a real Proxmox VE cluster, and hardly on real phones. Try it on a system you can
> afford to lose first, and read the [disclaimer](../DISCLAIMER.md).

## How it works

The pages (`client/`, `npm run build:app`) are packed into the app. The app shows them in a web view **at an address
on the node itself**, `https://<node>:8006/easyvisor-app/`. The app answers that address from its own files; the
request never reaches the node. Everything else on the address is the real node. So the page runs on the node's
own address, as it does in the browser extension, and the login cookie, the API, uploads and Proxmox's own
consoles work without a second version of any of them.

| Part | Where |
|---|---|
| List of servers, adding one | `ServersActivity.java` |
| The web view, the certificate check, files, the Back button | `ServerActivity.java` |
| Certificates | `Certs.java` |
| What the page asks the app for (the list of servers, saving a file) | `client/src/lib/inapp.ts` |
| What Back closes first | `client/src/lib/back.ts` |
| The phone layout, which a phone's browser gets too | `client/src/lib/phone.svelte.ts`, `BottomNav.svelte`, the end of `app.css` |

## Security

- **HTTPS only.** The first time, the app shows the certificate's SHA-256 fingerprint to compare with the server's. Then
  it accepts exactly that certificate, for that node only. When the node shows another one, nothing is sent until the
  person has compared and accepted it. Proxmox renews its certificate now and then, so this happens without an attack too.
- Certificates the phone knows (Let's Encrypt, or your own authority installed on the phone) need no question.
- **Passwords are never kept.** The web view keeps Proxmox's login ticket, which lasts two hours, in the app's private
  storage. Nothing of the app is backed up or moved to another phone.
- Links to other sites open in the browser. Only the page itself can talk to the app, not the consoles in it.

## Building

`.github/workflows/android.yml` builds the app, tries it on an emulated phone against a stand-in node
(`mobile/test/`), and keeps the APK with the run. With the Android SDK (platform 36) on your own computer:

```sh
cd client && npm ci && npm run build:app
cd ../mobile/android && ./gradlew assembleDebug    # app/build/outputs/apk/debug/app-debug.apk
```

A debug build is signed with the debug key of the computer that made it, and is called `com.centrovek.easyvisor.test`, so a
release can be installed beside it. Android installs a build over another one only when both have the same key: remove the
old test build first when it came from another computer. Each run on GitHub counts as another computer.

### A signed release

The key is not in the repository and must never be. Whoever has it can make updates that phones accept as Easyvisor, and
without it no update installs over an earlier release. So make it once, on your own computer (it needs `openssl`, and `gh`
signed in to GitHub):

```sh
mobile/release-key.sh Centrovek/easyvisor
```

It asks for a new password, puts the key in `~/easyvisor-key/easyvisor-release.p12`, and saves both as secrets of that repository
(`ANDROID_KEYSTORE` and `ANDROID_KEYSTORE_PASSWORD`). Keep a copy of the file and its password in a safe place.

- **On GitHub:** run the workflow "Android app" by hand on `main`. The signed APK, `easyvisor-android-<version>.apk`, is kept with that
  run. Always use the same repository: the version is the number of the run, and phones refuse a lower one.
- **On your computer:** set `EASYVISOR_KEYSTORE` to the file's full path and `EASYVISOR_KEYSTORE_PASSWORD` to its password, then run
  `./gradlew assembleRelease`. Without them the release is built unsigned, and phones refuse it.

`targetSdk` stays at 36 for now: apps built for Android 17 have to ask for access to the local network.

## Known limits

- You can't sign in with a security key as the second step, or through an OpenID realm. Authenticator codes, recovery keys and
  Yubico codes are supported.
- You have to sign in again when Proxmox's login ticket runs out.
