// Loads the choices of a form's fields. A field's choices may depend on other
// values, so they load again when a value they looked at changes, and only
// then: most come from the API, and people type in the other fields. An answer
// that a newer question has overtaken is dropped.
import type { Field, Opt, Vals } from './form.svelte';

type Load = { /** The values it looked at. */ seen: Map<string, string | undefined>; waits: boolean; got?: Opt[] };

export function choiceLoader() {
  const last = new Map<string, Load>();
  return (f: Field, v: Vals, apply: (o: Opt[]) => void) => {
    const was = last.get(f.k);
    // ones that answer at once may use more than the values, and cost nothing
    if (was?.waits && [...was.seen].every(([k, x]) => v[k] === x)) {
      if (was.got) { const o = was.got; queueMicrotask(() => { if (last.get(f.k) === was) apply(o); }); }
      return;
    }
    const load: Load = { seen: new Map(), waits: false };
    last.set(f.k, load);
    const watched = new Proxy({ ...v }, {
      get: (t, k: string) => { load.seen.set(k, t[k]); return t[k]; },
      has: (t, k: string) => { load.seen.set(k, t[k]); return k in t; },
      ownKeys: (t) => { for (const k of Object.keys(t)) load.seen.set(k, t[k]); return Reflect.ownKeys(t); },
    });
    const r = typeof f.options === 'function' ? f.options(watched) : f.options ?? [];
    load.waits = r instanceof Promise;
    Promise.resolve(r).then((o) => { if (last.get(f.k) === load) { load.got = o; apply(o); } },
      () => { if (last.get(f.k) === load) last.delete(f.k); }); // asked again at the next change
  };
}
