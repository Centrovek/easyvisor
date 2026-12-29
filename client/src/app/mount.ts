import { mount, unmount } from 'svelte';
import App from './App.svelte';
import tokens from './tokens.gen.css?inline';
import css from './app.css?inline';
import dialogs from './dialog.css?inline';
import { keepAlive } from '../lib/api';
import { language } from '../lib/langpick';
import { markAdvanced } from '../lib/advanced.svelte';
import { markPhone } from '../lib/phone.svelte';
import { setThemeTarget, loadAgentThemes } from '../lib/theme.svelte';

/**
 * Mount the Easyvisor app into `host`. In the extension the host is a shadow
 * root, so Easyvisor's styles and the stock UI's can't affect each other.
 */
export function mountApp(host: HTMLElement | ShadowRoot, props: { onClose?: () => void } = {}) {
  const style = document.createElement('style');
  style.textContent = tokens + css + dialogs;
  const root = document.createElement('div');
  root.className = 'ev-root';
  root.lang = language.replace('_', '-');
  // The chosen theme goes after the tokens, so its values win.
  const theme = document.createElement('style');
  host.append(style, theme, root);
  setThemeTarget(theme);
  loadAgentThemes();
  keepAlive();
  const stopAdv = markAdvanced(root);
  const stopPhone = markPhone(root);
  const app = mount(App, { target: root, props });
  return () => {
    unmount(app);
    stopAdv();
    stopPhone();
    setThemeTarget(null);
    theme.remove();
    style.remove();
    root.remove();
  };
}
