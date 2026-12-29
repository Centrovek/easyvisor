// The extension's script for the stock console pages (?console=), which
// Easyvisor shows in frames. Kept apart from main.ts, which carries the whole
// app: every console would load it for nothing.
import { showScrollbar, watchConsoleSocket } from './watch';

if (new URLSearchParams(location.search).has('console')) {
  watchConsoleSocket();
  showScrollbar();
}
