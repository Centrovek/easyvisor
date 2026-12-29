// The web build: a plain page served by the Go program on the node, on the
// node's own address (for now the proxy's -ui folder at /easyvisor/ui/).
import { mountApp } from '../app/mount';
import { showTabIcon } from '../lib/appicon.svelte';
import { back } from '../lib/back';
import { inApp } from '../lib/inapp';
import { language } from '../lib/langpick';
import { takeReturn } from '../lib/openid';

document.documentElement.lang = language.replace('_', '-');
takeReturn(false);
showTabIcon();
mountApp(document.getElementById('ev')!);
// asked by the app when the phone's Back button is pressed
if (inApp) Object.assign(window, { evBack: back });
