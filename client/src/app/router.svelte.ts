// Which page is showing. Routes look like "dash", "tasks", "node/node1",
// "node/node1/guests", "ct/102", "vm/200".
//
// In the web build the route lives in the address bar (#/node/node1), so
// pages can be bookmarked and Back works. In the extension the stock UI owns
// the address bar's #, so the route is kept in memory and in sessionStorage.

const KEY = 'ev_route';
const inExtension = () => !!document.getElementById('easyvisor-host');

/** The page this person chose to start on (lib/mypages.svelte.ts). */
const home = () => { try { return localStorage.getItem('ev_home') || 'dash'; } catch { return 'dash'; } };
function read(): string {
  if (!inExtension() && location.hash.startsWith('#/')) return location.hash.slice(2);
  return sessionStorage.getItem(KEY) ?? home();
}

export const route = $state({ path: read() });

export function go(path: string) {
  // another page starts at its top; Back is left to the browser, which knows where you were
  if (path !== route.path) scrollTo(0, 0);
  route.path = path;
  sessionStorage.setItem(KEY, path);
  if (!inExtension()) history.pushState({ ev: (history.state?.ev ?? 0) + 1 }, '', '#/' + path);
}

/** Back to the page before, when one was opened here. Tells whether there was one. */
export function goBack(): boolean {
  if (!history.state?.ev) return false;
  history.back();
  return true;
}

/** Remember the page for when this tab comes back from another site: a page opened from a bookmark is only in the address so far. */
export const keepRoute = () => sessionStorage.setItem(KEY, route.path);

if (typeof window !== 'undefined')
  window.addEventListener('popstate', () => {
    if (!inExtension() && location.hash.startsWith('#/')) route.path = location.hash.slice(2);
  });

/** A click handler for links: follow the route here instead of loading a page. */
export const nav = (path: string) => (e: MouseEvent) => {
  e.preventDefault();
  go(path);
};

/** The route split into its parts: ["node", "node1", "guests"]. */
export const parts = () => route.path.split('/');
