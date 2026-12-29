// One dialog for every "create" and "add" action: a list of fields, then a
// submit that calls the API. If it starts a task, the dialog waits for it and
// shows a failure in place; whatever the submit returns as `show` (an API
// token's secret, say) is shown once before the dialog closes.
import { opt, waitTask, taskOk } from './api';
import type { Cell } from '../app/tiles';
import { allGuests } from './cluster.svelte';
import { ask, catching } from './confirm.svelte';

export type Opt = [value: string, label: string];
export type Vals = Record<string, string>;
export type Field = {
  k: string;
  label: string;
  /** `multi` is a list of tick boxes; its value is the ticked ones, joined with commas. `date` is YYYY-MM-DD, `color` #rrggbb. */
  type?: 'text' | 'number' | 'password' | 'select' | 'multi' | 'check' | 'textarea' | 'file' | 'date' | 'color';
  /** Choices for a select; may load from the API, and may depend on other values. */
  options?: Opt[] | ((v: Vals) => Opt[] | Promise<Opt[]>);
  /** `multi`: draw a choice with tags; nothing = its label. The filter goes by the label. */
  cell?: (value: string, label: string) => Cell | undefined;
  def?: string | ((v: Vals) => string | Promise<string>);
  req?: boolean;
  help?: string;
  placeholder?: string;
  unit?: string;
  /** Hide the field unless this says so (from the other values). */
  show?: (v: Vals) => boolean;
  /** Return an error message, or nothing if the value is fine. */
  check?: (x: string, v: Vals) => string | void;
  /** Under "More options". */
  more?: boolean;
  wide?: boolean;
  /** File types a file field takes, like ".iso,.img". Its value is the file's name; the file itself is in `Ctx.files`.
   *  On a textarea: also offer to fill it from a file. */
  accept?: string;
  /** A button next to the field that looks something up: it can fill in values, suggest some, and leave a note. */
  btn?: { label: string; run: (v: Vals) => Promise<{ set?: Vals; hints?: Record<string, string[]>; note?: string }> };
};
/** What a submit can use while it runs: picked files, a progress line, and a way to be stopped (null: too late to stop). */
export type Ctx = { files: Record<string, File>; say: (m: string) => void; onCancel: (f: (() => void) | null) => void };
export type Done = void | string | { upid?: string; node?: string; show?: string; then?: string };
export type FormSpec = { title: string; intro?: string; warn?: string | ((v: Vals) => string | undefined); fields: Field[]; ok?: string | ((v: Vals) => string); submit: (v: Vals, ctx: Ctx) => Promise<Done>;
  /** A red button, for a submit that destroys something. */
  danger?: (v: Vals) => boolean;
  /** For long tasks: show the task's progress and let the person close the dialog while it runs. */
  long?: boolean;
  /** Instead of the usual wait for the task it started; returns the task's exit status or what went wrong. */
  wait?: (node: string, upid: string) => Promise<string>;
  /** After it worked, before the dialog closes. */
  done?: (v: Vals) => void };

/** For `cell`, when the choices are guests (their VM IDs) or nodes. */
export const guestCell = (vmid: string): Cell | undefined => { const r = allGuests().find((g) => String(g.vmid) === vmid); return r && { obj: { r }, id: true }; };
export const nodeCell = (node: string): Cell => ({ obj: { node } });

export const form = $state<{ spec: FormSpec | null }>({ spec: null });
export const openForm = (spec: FormSpec) => {
  // a form can't be filled in for several rows at once
  if (catching()) return void ask({ level: 'block', title: spec.title, body: 'This needs choices of its own, so do it by itself.' });
  form.spec = spec;
};
export const closeForm = () => { form.spec = null; };

/** The part of a task's latest log line worth showing: a percentage if it has one, or the line itself. */
export function progressOf(lines: string[]): string {
  for (const l of [...lines].reverse()) {
    const p = l.match(/(\d{1,3}(?:\.\d+)?)\s?%/);
    if (p) return `${p[1]}%`;
    if (l.trim() && l !== 'no content' && !l.startsWith('TASK ')) return l.trim().slice(0, 120);
  }
  return '';
}

/** Report a running task's progress every 2 s until the returned function is called. */
function follow(node: string, upid: string, say: (m: string) => void) {
  let start = 0, stop = false;
  const tick = async () => {
    const l = await opt<{ n: number; t: string }[]>(`/nodes/${node}/tasks/${encodeURIComponent(upid)}/log?start=${start}&limit=5000`);
    if (stop) return;
    const real = (l ?? []).filter((x) => x.t !== 'no content');
    const m = progressOf(real.map((x) => x.t));
    if (m) say(m);
    start += real.length;
    setTimeout(tick, 2000);
  };
  tick();
  return () => { stop = true; };
}

const noCtx: Ctx = { files: {}, say: () => {}, onCancel: () => {} };
/** Run the submit; wait for a task it started. Returns an error message, or a message to show, or ''. */
export async function runSubmit(spec: FormSpec, v: Vals, ctx: Ctx = noCtx, onTask: () => void = () => {}): Promise<{ err?: string; show?: string }> {
  try {
    const r = await spec.submit(v, ctx);
    const o = typeof r === 'string' ? { upid: r } : r ?? {};
    if (o.upid?.startsWith('UPID:')) {
      const node = o.node ?? o.upid.split(':')[1];
      onTask();
      const unfollow = spec.long ? follow(node, o.upid, ctx.say) : () => {};
      const st = await (spec.wait ? spec.wait(node, o.upid) : waitTask(node, o.upid, spec.long ? 6 * 3600 : 600));
      unfollow();
      if (!taskOk(st)) return { err: st === 'timeout' ? 'Still running; see Tasks.' : st };
    }
    spec.done?.(v);
    return { show: o.show };
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    return { err: m.length > 400 ? m.slice(0, 400) + '…' : m };
  }
}

// ---- small helpers the specs share
export const req = (x: string) => (x.trim() ? undefined : 'Needed.');
/** The ticked choices of a `multi` field. */
export const list = (x: string | undefined) => (x ?? '').split(',').filter(Boolean);
/** The choices plus the saved ones among them that are missing (a list that couldn't be read, or
 *  things this user may not see), so saving a `multi` field doesn't drop what was there. */
export const withSaved = (l: Opt[], saved: string[]): Opt[] => [...l, ...saved.filter((x) => !l.some(([y]) => y === x)).map((x): Opt => [x, x])];
export const ident = (x: string) => (/^[A-Za-z][A-Za-z0-9_.-]*$/.test(x) ? undefined : 'Letters, digits, - _ . only, starting with a letter.');
/** Drop empty values, so the API keeps its defaults. */
export const clean = (o: Record<string, string | number | undefined | null | false>) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false)) as Record<string, string | number>;
