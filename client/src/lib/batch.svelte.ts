// Doing one thing to several ticked rows. Each row's own action runs as if it
// were pressed by hand, but its question is held back: all of them are put in
// one dialog, and after a yes they run one after another, so nothing that a
// single delete checks or warns about is lost (docs/DESIGN-STANDARDS.md, "Several rows").
import { ask, catchAsks, type DialogSpec, type Fact } from './confirm.svelte';

export type Job = { /** what identifies it in its list */ key: string; name: string; run: () => unknown };
type Held = { job: Job; spec: DialogSpec; answer: (yes: boolean) => void; end: Promise<void> };

/** What it is doing now, for BatchDialog. */
export const batch = $state<{ now: { title: string; status: string; /** can still be stopped */ going: boolean } | null; stopping: boolean }>({ now: null, stopping: false });

let together: string[] = [];
/** Whether something that fits is being deleted in the same go, so it can't be counted on as what is left. */
export const goesToo = (fits: (key: string) => boolean) => together.some(fits);

const bare = (title: string) => title.replace(/\s*\?$/, '');
const sentence = (...parts: (string | undefined)[]) => parts.filter(Boolean).map((x) => (/[.!?…]$/.test(x!) ? x : x + '.')).join(' ');
/** The one question for all of them. Pure, so it can be tested. */
export function oneQuestion(title: string, ok: string, held: { name: string; spec: DialogSpec }[], refused: Fact[]): DialogSpec {
  const typed = held.some((h) => h.spec.level === 'typed'), bodies = new Set(held.map((h) => h.spec.body ?? '')), same = bodies.size === 1;
  const facts = held.flatMap(({ spec }): Fact[] => {
    const own = spec.facts ?? [];
    return [{ t: same ? bare(spec.title) : sentence(bare(spec.title), spec.body), ...(spec.level === 'typed' ? { k: 'w' as const } : {}) }, ...own.map((f) => ({ ...f, t: `${bare(spec.title)}: ${f.t}` }))];
  });
  // the number instead of a name: it is the same in every language, and it has to be looked up
  return { level: typed ? 'typed' : 'quick', danger: held.some((h) => h.spec.danger), title, body: same ? held[0]?.spec.body : undefined, facts: [...refused, ...facts], name: String(held.length), ok };
}

/**
 * Run `jobs` with one question for all. `verb` is the button they were started
 * with. Gives the keys of those that weren't done, or null when nothing was
 * done because the person said no.
 */
export async function runMany(verb: string, jobs: Job[]): Promise<string[] | null> {
  if (batch.now || !jobs.length) return null;
  const total = jobs.length, held: Held[] = [], bad = new Map<Job, Fact>();
  const wrong = (job: Job, text: string) => { if (!bad.has(job)) bad.set(job, { k: 'b', t: text }); };
  const settle = (job: Job, e: unknown) => wrong(job, `${job.name}: ${e instanceof Error ? e.message : e}`);
  const show = (status: string, going = false) => { batch.now = { title: `${verb} ${total}`, status, going }; };
  together = jobs.map((j) => j.key);
  batch.stopping = false;
  try {
    for (const [i, job] of jobs.entries()) {
      show(`${i + 1} / ${total}: ${job.name}`);
      let holding = () => {};
      const asked = new Promise<void>((r) => (holding = r));
      let mine: Held | undefined;
      catchAsks((spec) => {
        if (spec.level === 'block') { wrong(job, sentence(spec.title, spec.body)); return Promise.resolve(false); }
        return new Promise<boolean>((answer) => { mine = { job, spec, answer, end: Promise.resolve() }; holding(); });
      });
      const end = (async () => { await job.run(); })().catch((e) => settle(job, e));
      await Promise.race([asked, end]);
      if (mine) { (mine as Held).end = end; held.push(mine); }
    }
    if (held.length) {
      catchAsks(null);
      batch.now = null;
      const yes = await ask(oneQuestion(`${verb} ${held.length}?`, `${verb} ${held.length}`, held.map((h) => ({ name: h.job.name, spec: h.spec })), [...bad.values()]));
      let left = held;
      if (yes) {
        bad.clear();
        const skipped = jobs.filter((j) => !held.some((h) => h.job === j)).map((j) => j.key);
        for (const [i, h] of held.entries()) {
          if (batch.stopping) break;
          show(`${i + 1} / ${held.length}: ${h.job.name}`, i < held.length - 1);
          catchAsks((spec) => { wrong(h.job, sentence(spec.level === 'block' ? (spec.body?.includes(h.job.name) ? undefined : spec.title) : `${h.job.name}: ${bare(spec.title)}`, spec.body)); return Promise.resolve(false); });
          h.answer(true);
          await h.end;
          left = held.slice(i + 1);
        }
        catchAsks(null);
        batch.now = null;
        for (const h of left) h.answer(false);
        if (bad.size) await failed(bad.size, held.length, [...bad.values()]);
        return [...skipped, ...[...bad.keys()].map((j) => j.key), ...left.map((h) => h.job.key)];
      }
      for (const h of left) h.answer(false);
      return null;
    }
    catchAsks(null);
    batch.now = null;
    if (bad.size) await failed(bad.size, total, [...bad.values()]);
    return [...bad.keys()].map((j) => j.key);
  } finally {
    catchAsks(null);
    batch.now = null;
    together = [];
  }
}
const failed = (n: number, of: number, facts: Fact[]) => ask({ level: 'block', title: `${n} of ${of} didn't work`, facts });
