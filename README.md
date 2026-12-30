<img src="client/src/app/icons/first-look.webp" alt="" width="112">

# Easyvisor for Proxmox VE

A simpler, friendlier web front end for Proxmox VE, made for home labs.

Easyvisor sits on top of your existing Proxmox VE install, like a visor on a hypervisor. It talks to the
standard Proxmox VE API and doesn't replace or change the hypervisor itself.

> Easyvisor is an independent project. It is not affiliated with or endorsed by Proxmox Server Solutions GmbH.
> Proxmox® is a registered trademark of Proxmox Server Solutions GmbH.

<!-- HUMAN-ONLY:START — written by hand. AI tools must not edit anything between these markers. -->
## Hello, Welcome to Easyvisor
This entire repository and for that matter all of my repositories are entirely coded using AI. This section is the only section written by hand. I've created this project based on my frustrations with Proxmox. While I love all the features it has and that its made available to us for free. I find that its UI is lacking especially for someone using it for their homelab. I've spent days working with AI on this project to get it to feel right. I've been using it for a few weeks now and I enjoy working with it far more then how proxmox. Please let me know of any issues and I'll take a look at fixing it. Since I feel that AI code is essentially built from everyone's code. I will be making most of what I make, available for free.

Thanks for Visiting
--- Centrovek
Last update alpha 0.1
<!-- HUMAN-ONLY:END -->

## Status: alpha

This is an early version for people who like to try things. It is tested on one three-node test cluster with Proxmox VE 9.
**Don't use it on a cluster you can't afford to lose yet.** What you can do in it:

- Create, change, clone, migrate, back up, restore and destroy VMs and containers, one at a time or several at once
- Manage nodes, storage, Ceph, networks, the firewall, high availability, certificates, users and permissions
- Upgrade every node one after another, and rebuild a node after reinstalling it
- Install and update apps with the [community scripts](https://github.com/community-scripts/ProxmoxVE)
- Keep shells open while you move between pages
- Put together your own pages, and use it in English, German, French or Spanish, with your own [themes](docs/THEMES.md)

### Known limits

- **The browser extension is untested.** It opened and showed its pages against a stand-in for a node, but was never tried on a
  real server.
- **The Android app is untested.** It passed an automated test on an emulated phone against a stand-in for a node, but was never
  checked against a real cluster.
- **Rebuilding a node** worked twice on the test cluster, but its newest fixes haven't been through a whole rebuild yet. Removing
  a node for good was never tried. Use neither on a real cluster yet.
- **Users with limited rights:** the newest lists, cards and pages were only tried as root. Proxmox still checks every permission.
- **Themes** stay in your browser. The web server can't save them on the node for everyone yet.
- **The web server** still needs Proxmox's own web service on the same node for most requests, for consoles and for uploads.
- **Languages:** the German, French and Spanish texts weren't checked by native speakers.

**Never tried for real:** turning on the cluster firewall, applying network or SDN changes, creating a cluster, ordering
certificates, importing from ESXi, Proxmox Backup Server, PCI passthrough, a first start with Cloud-Init, uploads over 2 GB,
and sign-in through OpenID.

## Installing

Everything is on the [releases page](https://github.com/Centrovek/easyvisor/releases). Pick one of the first two; the agent comes
with both. For a phone, take the Android app, with or without the others:

| Download | What it is | Take it when |
|---|---|---|
| `easyvisor_<version>_amd64.deb` | The web server, with the agent | You want Easyvisor at an address of its own. **Start with this one** |
| `easyvisor-extension_<version>.zip` | The plugin, a browser extension | You don't want to install anything on the nodes. Not yet tried on a real server |
| `easyvisor-android-<version>.apk` | The Android app | You want the same pages on a phone. Not yet tried on a real cluster |
| `easyvisor-agent_<version>` | The agent alone, a small helper for a node | You want to read it, or put it on a node by hand. Most people don't need it |

### Web server

You need Proxmox VE 9 on an amd64 machine. Do this on every node that should have Easyvisor.

1. Open a shell on the node as root: in Proxmox VE, choose the node and then **Shell**.
2. Download the package and install it:

   ```
   cd /tmp
   wget https://github.com/Centrovek/easyvisor/releases/download/v0.4.0-alpha1/easyvisor_0.4.0.alpha1_amd64.deb
   apt install ./easyvisor_0.4.0.alpha1_amd64.deb
   ```

3. Open `https://<node>:8011` in your browser. It uses the node's own certificate, so expect the same warning as on port 8006
   if you never set up one of your own.
4. Sign in with your Proxmox account, then read and accept the notice about the risks.

Proxmox's own interface stays on port 8006. To change Easyvisor's port, edit `/etc/default/easyvisor` and run
`systemctl restart easyvisor-web`. Who may connect is set in `/etc/default/pveproxy`.

**Update:** install the newer package the same way. **Remove:** `apt remove easyvisor`.

### Plugin (browser extension)

It adds an Easyvisor button to Proxmox VE's own page. It is for Chrome and other browsers based on Chromium, such as Edge and
Brave, and isn't in their stores, so you load it yourself:

1. Download [easyvisor-extension_0.4.0-alpha1.zip](https://github.com/Centrovek/easyvisor/releases/download/v0.4.0-alpha1/easyvisor-extension_0.4.0-alpha1.zip).
2. Unpack it into a folder that you keep. The browser loads the extension from there each time.
3. Open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and choose the `easyvisor-extension` folder.
4. Sign in to Proxmox VE on port 8006, press the extension's icon, then **Allow and connect**. It stays off on every other site.

**Update:** replace the files in the folder and press the reload arrow on the extension's card. **Remove:** press **Remove** there.

### Android app

**It is untested:** it passed an automated test on an emulated phone, and was never checked against a real cluster. You need
Android 10 or newer. Nothing has to be installed on the nodes.

1. On the phone, download [easyvisor-android-0.1.1-alpha.apk](https://github.com/Centrovek/easyvisor/releases/download/v0.4.0-alpha1/easyvisor-android-0.1.1-alpha.apk)
   and open it. Android asks whether your browser may install apps; allow it, and turn that off again afterwards.
2. Press **Add a server** and type its address, such as `192.0.2.10`.
3. Compare the certificate fingerprint that the app shows with the server's, then accept it and sign in.

**Update:** open the newer file, it installs over the old one. **Remove:** like any other app. How it works, how to build it and its
limits are in [mobile/README.md](mobile/README.md).

### Agent

You normally don't install it yourself. The web server's package brings it, and on other nodes Easyvisor asks before it puts the
agent there, the first time something needs it. To do it by hand, as root on the node:

```
cd /tmp
wget https://github.com/Centrovek/easyvisor/releases/download/v0.4.0-alpha1/easyvisor-agent_0.8.20
install -D -m 755 easyvisor-agent_0.8.20 /opt/easyvisor/easyvisor-agent
/opt/easyvisor/easyvisor-agent version
```

The last line should answer `0.8.20`. Don't do this on a node that has the web server's package. **Remove:** delete that file.

### Building them yourself

On a computer with Debian or Ubuntu, Git, zip, Node.js 22 and Go 1.27 or later, run `deploy/package/build.sh --release` for the package
(it ends up in `deploy/package/out/`) and `deploy/build-extension.sh` for the plugin.

## How it works

There are three ways to use it. They show the same pages, and differ in how those reach Proxmox VE:

![Easyvisor's three working modes. The plugin does everything through Proxmox's web server on port 8006. With the agent, extra tasks go through a shell of that same web server to the agent. Easyvisor's own web server on port 8011 goes around it, but still uses it for most settings, uploads, consoles and other nodes.](docs/working-modes.png)

| | 1. Plugin | 2. Plugin with agent | 3. Own web server |
|---|---|---|---|
| What you install | An extension in your browser | The extension, and a small file on the node. Easyvisor asks before it puts it there | A package on the node |
| Where you open it | Proxmox's address, port 8006 | Proxmox's address, port 8006 | Its own address, port 8011 |
| Browsers | Chrome, Edge, Brave and similar | Chrome, Edge, Brave and similar | Any |
| Everyday work: VMs, containers, storage, backups, network, firewall, Ceph | ✓ | ✓ | ✓ |
| Consoles and shells | ✓ | ✓ | ✓ |
| Own pages, themes, live graphs, four languages | ✓ | ✓ | ✓ |
| Community scripts | In a shell you watch | ✓ As a task that goes on by itself * | ✓ As a task that goes on by itself * |
| Unlock a container, check its filesystem | Gives you the command to run | ✓ With a button * | ✓ With a button * |
| Shells that stay after you close the page | No | ✓ * | ✓ * |
| Upgrade all nodes, one after another | No | ✓ * | ✓ * |
| Rebuild a node after reinstalling it | No | ✓ * | ✓ * |
| Extra tasks (*) on other nodes | No | ✓ With the agent there | ✓ With the agent there |
| Works while Proxmox's web server is down | No | No | Basics only: sign in, dashboard, start and stop guests on its own node |
| Tried on real servers | Not yet | The agent yes, the plugin not yet | Yes, on the test cluster |

\* Only when signed in as `root@pam`. The Android app works like mode 1.

Easyvisor's web server runs on a Proxmox VE node, on a port of its own (8011). You sign in with your Proxmox account, and
Proxmox still checks every permission. No Proxmox file is changed, and the standard interface stays available on port 8006.
It has two parts: `server/web/` (Go) answers the browser without root rights, and `server/runner/` (Perl) runs as root and uses
Proxmox's own code.

A few things can't be done through the Proxmox API, such as unlocking a container. The web server does those on its own node,
for root only. For other nodes, Easyvisor offers to install a small helper there, the agent (`agent/easyvisor-agent`). It runs
only while it has something to do, listens on no port, and accepts a fixed list of actions.

## Trying it without installing anything

This runs on your own computer and is reachable only from there (plain HTTP). It needs Node.js 22 and Go 1.27 or later:

```
cd client
npm ci
npm run build:web
cd ..
go -C spike/proxy run . -upstream https://<node>:8006 -app ../../client/dist/web
```

Then open `http://127.0.0.1:8010/easyvisor/app/`. It works on the node you name, so the risks are the same.

## Reporting a problem

Open an issue on GitHub, with your Proxmox VE version and what you did. Leave out passwords, tokens and addresses you want to
keep private. For a security problem, use **Report a vulnerability** on the repository's Security page instead, so it doesn't
become public before there is a fix.

## Risk and license

**You use Easyvisor at your own risk.** It can stop guests, erase disks and cut nodes off from the network, and it comes without
any warranty. Read [DISCLAIMER.md](DISCLAIMER.md) first; Easyvisor also asks you to accept it before it opens the first time.

Easyvisor is free software under the [GNU Affero General Public License, version 3](LICENSE) only.

It contains a list of firewall macros from Proxmox VE (AGPL-3.0, Copyright Proxmox Server Solutions GmbH) and a list of
apps from the community-scripts project ([MIT](LICENSES/community-scripts-MIT.txt)). The licenses of the libraries in it are in
[LICENSES/bundled.txt](LICENSES/bundled.txt).

## Notes on Proxmox licensing and naming

Checked against Proxmox's EULA, Subscription Agreement v4.5 (Jan 2026) and 2026 brand guideline:

- **Modifying or replacing the UI is allowed.** Proxmox VE is licensed under the GNU AGPLv3.
- **Branding:** don't use the Proxmox logo, and don't put "Proxmox" in the project, app or domain name.
  The form "Easyvisor for Proxmox VE" is the one the brand guideline suggests for third-party tools.
- **AGPL:** code copied from Proxmox's own programs is AGPLv3, so Easyvisor is too and offers its source to its users.
- **Support:** Proxmox doesn't support third-party software, so issues should be reproduced on the stock UI
  before reporting them to Proxmox.
