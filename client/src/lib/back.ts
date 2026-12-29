// The phone's Back button or gesture, which the app asks about first: it closes
// what lies over the page, then goes to the page before. False on the first page.
// The app can't go back by itself: a web view skips pages it saw no tap on.
import { goBack } from '../app/router.svelte';
import { dock } from './consoles.svelte';
import { phone } from './phone.svelte';

export function back(): boolean {
  if (document.querySelector('.ev-dlg[open]:not(.cover)')) {
    // every dialog but the sign-in closes with Escape, and asks first when something would be lost
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    return true;
  }
  if (phone.menu) return !(phone.menu = false);
  if (phone.on && dock.open.length && !dock.min) return (dock.min = true);
  return goBack();
}
