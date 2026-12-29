// Several ticked rows done in one go: one question, one after another.
import { beforeEach, describe, expect, test } from 'vitest';
import { batch, goesToo, oneQuestion, runMany } from './batch.svelte';
import { ask, closeDialog, dialog, type DialogSpec } from './confirm.svelte';
import { form, openForm } from './form.svelte';
import { keysOf, tickRange } from '../app/tiles/cell';

const until = async (f: () => unknown) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 1)); expect(f()).toBeTruthy(); };
let log: string[] = [];
const job = (name: string, spec: Partial<DialogSpec> = {}, run = async () => {}) => ({ key: name, name, run: async () => {
  if (!(await ask({ level: 'quick', title: `Delete ${name}?`, body: 'Gone for good.', ...spec }))) { log.push(`no ${name}`); return; }
  try { await run(); log.push(name); } catch (e) { ask({ level: 'block', title: `Couldn't delete ${name}`, body: (e as Error).message }); }
} });
beforeEach(() => { log = []; if (dialog.current) closeDialog(false); form.spec = null; });

describe('several rows at once', () => {
  test('one question, then one after another', async () => {
    let busy = 0, most = 0;
    const slow = async () => { most = Math.max(most, ++busy); await new Promise((r) => setTimeout(r, 3)); busy--; };
    const p = runMany('Delete', [job('a', {}, slow), job('b', {}, slow), job('c', {}, slow)]);
    await until(() => dialog.current);
    expect(dialog.current).toMatchObject({ level: 'quick', title: 'Delete 3?', ok: 'Delete 3', body: 'Gone for good.' });
    expect(log).toEqual([]);
    closeDialog(true);
    expect(await p).toEqual([]);
    expect(log).toEqual(['a', 'b', 'c']);
    expect(most).toBe(1);
    expect(batch.now).toBe(null);
  });
  test('no means nothing happens', async () => {
    const p = runMany('Delete', [job('a'), job('b')]);
    await until(() => dialog.current);
    closeDialog(false);
    expect(await p).toBe(null);
    await until(() => log.length === 2);
    expect(log).toEqual(['no a', 'no b']);
  });
  test('what is refused is said before the yes, and stays ticked', async () => {
    const p = runMany('Delete', [job('a', { level: 'block', title: 'a is protected' }), job('b')]);
    await until(() => dialog.current);
    expect(dialog.current!.facts![0]).toEqual({ k: 'b', t: 'a is protected. Gone for good.' });
    expect(dialog.current!.ok).toBe('Delete 1');
    closeDialog(true);
    expect(await p).toEqual(['a']);
    expect(log).toContain('b');
  });
  test('a failure does not stop the others', async () => {
    const p = runMany('Delete', [job('a', {}, async () => { throw new Error('in use'); }), job('b')]);
    await until(() => dialog.current);
    closeDialog(true);
    await until(() => dialog.current);
    expect(dialog.current).toMatchObject({ level: 'block', title: "1 of 2 didn't work", facts: [{ k: 'b', t: "Couldn't delete a. in use." }] });
    closeDialog(false);
    expect(await p).toEqual(['a']);
    expect(log).toEqual(['b']);
  });
  test('a second question is never answered for the person', async () => {
    const p = runMany('Delete', [job('a', {}, async () => { if (!(await ask({ level: 'typed', title: 'This could cut you off', name: 'x' }))) throw new Error('Not saved.'); }), job('b')]);
    await until(() => dialog.current);
    closeDialog(true);
    await until(() => dialog.current);
    expect(dialog.current!.facts).toEqual([{ k: 'b', t: 'a: This could cut you off.' }]);
    closeDialog(false);
    expect(await p).toEqual(['a']);
  });
  test('an action with a form of its own is left out', async () => {
    const p = runMany('Delete', [{ key: 'a', name: 'a', run: () => openForm({ title: 'Remove a', fields: [], submit: async () => {} }) }]);
    await until(() => dialog.current);
    expect(form.spec).toBe(null);
    expect(dialog.current!.level).toBe('block');
    closeDialog(false);
    expect(await p).toEqual(['a']);
  });
  test('actions that ask nothing just run', async () => {
    expect(await runMany('Turn on', ['a', 'b'].map((x) => ({ key: x, name: x, run: async () => { log.push(x); } })))).toEqual([]);
    expect(log).toEqual(['a', 'b']);
    expect(dialog.current).toBe(null);
  });
  test('the rows know what goes with them', async () => {
    let too = false;
    await runMany('Delete', [{ key: 'a', name: 'a', run: () => { too = goesToo((k) => k === 'b'); } }, { key: 'b', name: 'b', run: () => {} }]);
    expect(too).toBe(true);
    expect(goesToo((k) => k === 'b')).toBe(false);
  });
});

describe('the question', () => {
  const spec = (title: string, more: Partial<DialogSpec> = {}): { name: string; spec: DialogSpec } => ({ name: title, spec: { level: 'quick', title: `Delete ${title}?`, body: 'x', ...more } });
  test('one that needs typing makes the whole batch need it', () => {
    expect(oneQuestion('Delete: 2?', 'Delete 2', [spec('a'), spec('b', { level: 'typed', name: 'b' })], [])).toMatchObject({ level: 'typed', name: '2' });
  });
  test('different texts stay with their row', () => {
    const q = oneQuestion('t', 'ok', [spec('a', { body: 'One.' }), spec('b', { body: 'Two.', facts: [{ k: 'w', t: 'Used' }] })], []);
    expect(q.body).toBeUndefined();
    expect(q.facts).toEqual([{ t: 'Delete a. One.' }, { t: 'Delete b. Two.' }, { k: 'w', t: 'Delete b: Used' }]);
  });
});

test('shift ticks everything in between', () => {
  const k = ['a', 'b', 'c', 'd'];
  expect(tickRange(k, ['a'], 'a', 'c', true)).toEqual(['a', 'b', 'c']);
  expect(tickRange(k, ['a', 'b', 'c', 'd'], 'd', 'b', false)).toEqual(['a']);
  expect(tickRange(k, [], undefined, 'b', true)).toEqual(['b']);
  expect(tickRange(k, [], 'gone', 'b', true)).toEqual(['b']);
});

describe('rows known only by their place', () => {
  test('keep their key when one is added before them', () => {
    const was = keysOf(['a', 'b', 'c']), is = keysOf(['new', 'a', 'b', 'c']);
    expect(is.slice(1)).toEqual(was);
  });
  test('are told apart when they are alike', () => expect(new Set(keysOf(['a', 'a', 'b', 'a'])).size).toBe(4));
});
