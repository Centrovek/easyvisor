import { expect, test } from 'vitest';
import { CONSOLE_KEYS, keyText } from './consolekeys';

test('keys send what a terminal expects', () => {
  expect(keyText('^c')).toBe('\x03');
  expect(keyText('^d')).toBe('\x04');
  expect(keyText('up')).toBe('\x1b[A');
  expect(keyText('up', true)).toBe('\x1bOA');
  expect(keyText('pgup', true)).toBe('\x1b[5~');
});
test('every key on the row sends something', () => {
  for (const [k] of CONSOLE_KEYS) expect(keyText(k), k).not.toBe('');
});
