/** Test harness for the controller's step play, reviews and stages: a fake clock, a shared record port, synthetic content. */
import { mulberry32 } from '../../Exercises/rng';
import type { ExploreBadge, SectionContent } from '../content';
import { ExploreController } from '../controller';
import type { ExploreDeps } from '../controller';
import { ExploreProgressStore } from '../store';
import type { ExploreRecordPort } from '../store';
import type { BadgeDef } from '../types';
import { fakeText, memoryPort, stepBadge, stepSectionContent } from './helpers';

export const DAY_MS = 86_400_000;
export const START = Date.parse('2026-03-02T10:00:00Z');

export function exploreBadge(def: BadgeDef, strings: Partial<ExploreBadge['strings']> = {}): ExploreBadge {
  return {
    def, books: [1], sortOrder: 0, artKey: 'x', emblems: [], requires: [], moduleUuid: 'u', difficulty: 'easy',
    strings: { badge: {}, groups: {}, sections: {}, points: {}, levels: {}, steps: {}, people: {}, ...strings },
  };
}

export interface Clock { t: number; iso(): string; plusDays(n: number): void; plusMinutes(n: number): void }
export function makeClock(start = START): Clock {
  const c: Clock = { t: start, iso: () => new Date(c.t).toISOString(), plusDays(n) { c.t += n * DAY_MS; }, plusMinutes(n) { c.t += n * 60_000; } };
  return c;
}

export interface Harness {
  port: ReturnType<typeof memoryPort>;
  clock: Clock;
  ctl: ExploreController;
  /** Another controller (another device) over the same port and clock. */
  another(extra?: Partial<ExploreDeps>): Promise<ExploreController>;
  deps: ExploreDeps;
}

export async function harness(o: { def?: BadgeDef; port?: ExploreRecordPort & { rows: Map<string, unknown>; writes: number }; clock?: Clock; content?: (b: string, s: string) => SectionContent | null; extra?: Partial<ExploreDeps>; skipLoad?: boolean } = {}): Promise<Harness> {
  const port = (o.port ?? memoryPort()) as ReturnType<typeof memoryPort>;
  const clock = o.clock ?? makeClock();
  const def = o.def ?? stepBadge();
  const make = (extra: Partial<ExploreDeps> = {}): ExploreController => new ExploreController({
    loadBadges: async () => [exploreBadge(def)], store: new ExploreProgressStore(port, () => clock.iso()), text: fakeText(), bookName: (n) => `B${n}`,
    readerBible: () => 'KJV', rng: () => mulberry32(11), now: () => clock.iso(), tz: () => 0,
    loadSection: async (b, s) => (o.content ? o.content(b, s) : stepSectionContent(b, s)),
    verifyTestingKey: async (k) => k === 'open-sesame', ...o.extra, ...extra,
  });
  const deps = {} as ExploreDeps;
  const ctl = make();
  if (!o.skipLoad) await ctl.load('en');
  return { port, clock, ctl, deps, async another(extra) { const c = make(extra); await c.load('en'); return c; } };
}

/**
 * Answer every question of a run: right, except that an id in `wrong` is missed when first shown (it comes back until right),
 * and `wrongWhen(id, n)` misses any presentation it names (`n` counts the answers so far).
 */
export async function playOut(run: { current(): { id: string } | null; answer(a: { firstTry: boolean }): unknown; next(): unknown }, o: { wrong?: ReadonlySet<string>; wrongWhen?: (id: string, nth: number) => boolean; limit?: number } = {}): Promise<number> {
  let n = 0;
  const limit = o.limit ?? 400;
  const shown = new Set<string>();
  for (let q = run.current(); q && n < limit; q = run.current()) {
    const bad = (o.wrong?.has(q.id) && !shown.has(q.id)) || o.wrongWhen?.(q.id, n);
    shown.add(q.id);
    run.answer({ firstTry: !bad });
    run.next();
    n++;
  }
  return n;
}

/** Finish every step of a section (all right). Returns the last outcome. */
export async function playSection(ctl: ExploreController, badge: string, section: string) {
  let last;
  for (const key of ['one', 'two', 'check']) {
    const run = await ctl.openStep(badge, section, key);
    await playOut(run);
    last = await run.finish();
  }
  return last!;
}
