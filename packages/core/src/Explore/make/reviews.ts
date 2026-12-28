/**
 * Reviews and replays of the app-made content model (design-content.md section 3).
 *
 * Section review: the `check` turn over the whole section, harder forms first. The section's verses, lines and
 * entries are split in three by a hash of their id and one third is used per review (`part`), so nothing repeats
 * between the three. Badge review: stage `sections` is the same section by section, a word bank allowed; `mixed` has
 * all makers over all sections with first letters; `book` has `order`, `first`, `last` and `after` over lines of
 * *different* sections in Bible order, `place` with section titles, typed names and blanks with no help. Lines of
 * an overview are not mixed with lines of other sections (they tell the same events). A replay is the same call with
 * a new seed (`replaySeed`).
 */
import { mulberry32, seedFrom, shuffled } from '../../Exercises/rng';
import type { PlayQuestion, SequencePlay } from '../play';
import type { BlankHelp, VerseRange } from '../types';
import type { MakeEnv, MakerName } from './env';
import { placeQ } from './choice';
import { Maker } from './maker';
import type { Opt } from './maker';
import { MAKERS, RECIPES, STEP, prepare, secondsOf } from './recipes';
import { VerseStore } from './rich';

/** The seed of the n-th replay of a run: a new seed, so a replay asks other verses, lines, gaps and choices. */
export const replaySeed = (seed: number, replay: number): number => seedFrom(seed, 0x5eed, replay);

export interface ReviewInput {
  ctx: MakeEnv;
  seed: number;
  /** Which third of the section's verses, lines and entries this review draws from (0, 1 or 2). */
  part?: 0 | 1 | 2;
  /** Ids of questions already made in this section. */
  exclude?: Iterable<string>;
  /** Time to fill; default the section's `reviewMinutes` (8 when absent). */
  seconds?: number;
  /** At most this many questions (default 40). */
  count?: number;
  /** Help for `blanks`; default none. */
  help?: BlankHelp;
  /** Harder forms (default true). */
  harder?: boolean;
  /** The makers (default: the `check` turn). */
  kinds?: readonly MakerName[];
}

function fillTurn(m: Maker, turn: readonly MakerName[], max: Partial<Record<MakerName, number>>, o: { seconds: number; count: number; help: BlankHelp; kinds?: readonly MakerName[]; ranges: readonly VerseRange[]; scale: number }): PlayQuestion[] {
  const out: PlayQuestion[] = [];
  const count: Partial<Record<MakerName, number>> = {};
  let dry = 0, time = 0;
  m.startStep();
  for (let k = 0; dry < turn.length && k < 400 && time < o.seconds && out.length < o.count; k++) {
    const n = turn[k % turn.length]!;
    if ((o.kinds && o.kinds.length && !o.kinds.includes(n)) || (count[n] ?? 0) >= Math.max(1, Math.ceil((max[n] ?? 1) * o.scale))) { dry++; continue; }
    // A line, verse or entry is the subject of one question per round of the turn: the step rules hold per round.
    if (k > 0 && k % turn.length === 0) m.startStep();
    const q = MAKERS[n](m, o.ranges, o.help);
    if (q) { out.push(q); count[n] = (count[n] ?? 0) + 1; time += secondsOf(q); dry = 0; } else dry++;
  }
  return out;
}

/** One section review: the `check` turn over the whole section, in the harder forms, one third of the content. */
export async function makeSectionReview(i: ReviewInput): Promise<PlayQuestion[]> {
  const env = i.ctx;
  const store = new VerseStore(env.text, env.translation);
  await prepare(env, store, { odd: true });
  const m = new Maker(env, store, { seed: seedFrom(i.seed, 0x7e11), exclude: i.exclude, harder: i.harder ?? true, part: i.part ?? 0 });
  const seconds = i.seconds ?? (env.section.reviewMinutes ?? 8) * 60;
  return fillTurn(m, RECIPES.check.turn, RECIPES.check.max, {
    seconds, count: i.count ?? 40, help: i.help ?? 'none', kinds: i.kinds, ranges: env.section.ranges, scale: Math.max(1, Math.ceil(seconds / STEP.seconds)),
  });
}

// ---- badge reviews ----

export interface BadgeReviewInput {
  /** `sections`, `mixed` or `book` (a badge level's stage `mix`). */
  stage: 'sections' | 'mixed' | 'book';
  /** One environment per section of the badge, in Bible order. The overview (`section.required`) is not mixed with the others for lines. */
  sections: MakeEnv[];
  seed: number;
  /** Ids of questions already made, by section key then id (`<section>/<id>` also works). */
  exclude?: Iterable<string>;
  /** The stage's time (default 40 minutes). */
  seconds?: number;
  count?: number;
  /** Which third of each section's content. */
  part?: 0 | 1 | 2;
  /** The stage's help; default per stage: bank, letters, none. */
  help?: BlankHelp;
}

const STAGE_HELP: Record<BadgeReviewInput['stage'], BlankHelp> = { sections: 'bank', mixed: 'letters', book: 'none' };
const ALL_MAKERS: MakerName[] = [...new Set([...RECIPES.know.turn, ...RECIPES.order.turn, ...RECIPES.names.turn, ...RECIPES.closer.turn, ...RECIPES.check.turn])];

export async function makeBadgeReview(i: BadgeReviewInput): Promise<PlayQuestion[]> {
  if (i.sections.length === 0) return [];
  const help = i.help ?? STAGE_HELP[i.stage];
  const seconds = i.seconds ?? 40 * 60, count = i.count ?? 60;
  const store = new VerseStore(i.sections[0]!.text, i.sections[0]!.translation);
  const excluded = [...(i.exclude ?? [])];
  const envs = i.sections;
  for (const env of envs) await prepare(env, store, { odd: false });
  const per = Math.max(1, Math.ceil(seconds / envs.length));
  const makers = envs.map((env, k) => new Maker(env, store, {
    seed: seedFrom(i.seed, 0xb0ad, k), harder: i.stage !== 'mixed', part: i.part ?? 0,
    exclude: excluded.filter((id) => id.startsWith(`${env.section.key}/`)).map((id) => id.slice(env.section.key.length + 1)).concat(excluded.filter((id) => !id.includes('/'))),
  }));
  const rng = mulberry32(seedFrom(i.seed, 0xb00c));
  const lists: PlayQuestion[][] = [];
  if (i.stage === 'book') {
    // Typed names, blanks with no help and place with section titles, per section; then lines across sections.
    const kinds: MakerName[] = ['name', 'blanks', 'number'];
    for (const m of makers) {
      const own = fillTurn(m, ['name', 'blanks', 'name', 'number', 'blanks'], { name: 3, blanks: 3, number: 2 }, { seconds: per * 0.4, count: Math.ceil(count / envs.length), help, kinds, ranges: m.env.section.ranges, scale: 1 });
      const p = (m.env.sectionTitles && placeQ(m, m.env.section.ranges, 'sections')) || null;
      lists.push(p ? [...own, p] : own);
    }
    lists.push(bookLines(makers, Math.ceil(count / 3), rng));
  } else {
    const turn = i.stage === 'mixed' ? ALL_MAKERS : RECIPES.check.turn;
    const max = i.stage === 'mixed' ? Object.fromEntries(ALL_MAKERS.map((n) => [n, 2])) : RECIPES.check.max;
    for (const m of makers) lists.push(fillTurn(m, turn, max, { seconds: per, count: Math.ceil(count / envs.length) + 1, help, ranges: m.env.section.ranges, scale: Math.max(1, Math.ceil(per / STEP.seconds)) }));
  }
  // Round-robin over the lists so no section comes in a block, within the time.
  const out: PlayQuestion[] = [];
  let time = 0;
  for (let r = 0; out.length < count && time < seconds * 1.2; r++) {
    let any = false;
    for (const l of lists) { const q = l[r]; if (q) { out.push(q); time += secondsOf(q); any = true; if (out.length >= count) break; } }
    if (!any) break;
  }
  return out;
}

// ---- book review: lines of different sections in Bible order ----

interface BookLine { key: string; text: string; start: number; end: number; section: string; type: 'events' | 'thoughts'; maker: Maker }

/** `order`, `first`, `last` and `after` over lines of different sections (never the overview's, never two of one section). */
function bookLines(makers: Maker[], count: number, rng: () => number): PlayQuestion[] {
  const lines: BookLine[] = makers.filter((m) => !m.env.section.required).flatMap((m) => m.ordered().map((e) => ({
    key: `${m.env.section.key}:${e.key}`, text: e.text, start: e.verseStart, end: e.verseEnd, section: m.env.section.key, type: m.kind, maker: m,
  }))).sort((a, b) => a.start - b.start);
  const out: PlayQuestion[] = [];
  const used = new Set<string>();
  const m0 = makers.find((m) => !m.env.section.required) ?? makers[0]!;
  const ask = (maker: string, line: BookLine) => ({ id: `${maker}`, prompt: `${maker}.${line.type}`, text: m0.prompt(`${maker}.${line.type}`) });
  const distinct = (n: number): BookLine[] | null => {
    for (let t = 0; t < 30; t++) {
      const got: BookLine[] = [];
      for (const l of shuffled(lines, rng)) if (got.length < n && !got.some((x) => x.section === l.section || (x.start <= l.end && l.start <= x.end))) got.push(l);
      got.sort((a, b) => a.start - b.start);
      const key = got.map((x) => x.key).join('-');
      if (got.length === n && !used.has(key)) { used.add(key); return got; }
    }
    return null;
  };
  const opt = (l: BookLine): Opt => ({ text: l.text });
  for (let k = 0; out.length < count && k < count * 4; k++) {
    const kind = (['order', 'first', 'last', 'after'] as const)[k % 4]!;
    if (kind === 'order') {
      const got = distinct(5) ?? distinct(4) ?? distinct(3);
      const a = got && ask('order', got[0]!);
      if (!got || !a?.text) continue;
      const q: SequencePlay = { id: `order.${got.map((x) => x.key).join('-')}`, kind: 'sequence', form: 'sequence', tier: 2, maker: 'order', prompt: a.prompt, ask: a.text, items: got.map((x) => x.text), verses: got.map((x) => ({ start: x.start, end: x.start })), harder: true };
      out.push(q);
    } else if (kind === 'first' || kind === 'last') {
      const got = distinct(4);
      if (!got) continue;
      const r = kind === 'first' ? got[0]! : got[got.length - 1]!;
      const q = r.maker.choice({ maker: kind, tier: 1, prompt: `${kind}.${r.type}`, id: `${kind}.${r.key}`, verses: [r.start], right: opt(r), wrong: got.filter((x) => x !== r).map(opt) });
      if (q) out.push(q);
    } else {
      // The next line that belongs to another section; wrong choices from sections that are neither.
      const i = Math.floor(rng() * lines.length), e = lines[i];
      const r = e && lines.slice(i + 1).find((x) => x.section !== e.section);
      if (!e || !r || used.has(`after:${e.key}`)) continue;
      const wrong = shuffled(lines.filter((x) => x.section !== e.section && x.section !== r.section), rng).slice(0, 3);
      if (wrong.length < 3) continue;
      const q = e.maker.choice({ maker: 'after', tier: 2, prompt: `after.${e.type}`, id: `after.${e.key}`, verses: [e.start, r.start], right: opt(r), wrong: wrong.map(opt), passage: [{ t: e.text }] });
      if (q) { used.add(`after:${e.key}`); out.push(q); }
    }
  }
  return out;
}
