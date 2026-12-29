// The keys above the phone's keyboard in a terminal: the ones it doesn't have.
/** [key, what the button shows, its full name] */
export const CONSOLE_KEYS: [string, string, string][] = [['esc', 'Esc', 'Escape'], ['tab', 'Tab', 'Tab'], ['^c', '^C', 'Ctrl+C: stop what is running'], ['up', '↑', 'Up'], ['down', '↓', 'Down'], ['left', '←', 'Left'], ['right', '→', 'Right'], ['^d', '^D', 'Ctrl+D: end the input or the shell'], ['^z', '^Z', 'Ctrl+Z: pause what is running'], ['^r', '^R', 'Ctrl+R: search earlier commands'], ['^l', '^L', 'Ctrl+L: clear the screen'], ['^x', '^X', 'Ctrl+X: leave nano'], ['^o', '^O', 'Ctrl+O: save in nano'], ['home', '⇤', 'Start of the line'], ['end', '⇥', 'End of the line'], ['pgup', 'PgUp', 'Page up'], ['pgdn', 'PgDn', 'Page down']];

const ARROWS: Record<string, string> = { up: 'A', down: 'B', right: 'C', left: 'D', home: 'H', end: 'F' };
const REST: Record<string, string> = { esc: '\x1b', tab: '\t', pgup: '\x1b[5~', pgdn: '\x1b[6~' };
/** What a terminal sends for a key. Programs such as vim and less ask for the other form of the arrow keys (`appMode`). */
export function keyText(key: string, appMode = false): string {
  if (key.startsWith('^')) return String.fromCharCode(key.charCodeAt(1) & 31);
  return key in ARROWS ? `\x1b${appMode ? 'O' : '['}${ARROWS[key]}` : REST[key] ?? '';
}
