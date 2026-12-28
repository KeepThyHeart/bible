/**
 * The app-made content model inside the runs (design-content.md): a section whose steps list no fills gets its made
 * questions from `make/makeForStep`, its reviews from `makeSectionReview` and its badge stages from `makeBadgeReview`.
 * Everything here is deterministic for the same seed and the same stored progress, so a resumed run asks the same
 * questions with the same ids. Sections of older modules (steps with `fill`) keep the old path in `stepRun.ts`.
 */
import { mulberry32, seedFrom, shuffled } from '../Exercises/rng';
import type { BadgeCatalog, ExploreBadge, SectionContent, WrittenQuestion } from './content';
import { CHECK_REVIEW, MAKERS, Maker, STEP, makeBadgeReview, makeForStep, makeSectionReview, prepare, replaySeed } from './make';
import type { MakeEnv, MakeStep, MakerName } from './make';
import { orderOf } from './make/list';
import type { Line } from './make/maker';
import { VerseStore } from './make/rich';
import { verseOrderOf } from './make/order';
import { one } from './make/shared';
import { pickReviewQuestions } from './pacing';
import type { PlayQuestion } from './play';
import { rangesContain } from './ranges';
import { hasHarder, isPlayableWritten, playWritten, sectionMisses, sectionTitleMap } from './runSupport';
import type { RunHost } from './runSupport';
import { MAKER_NAMES } from './make/env';
import { MAX_STEP_QUESTIONS } from './steps';
import { hashId } from './stages';
import { stepKey } from './types';
import type { BlankHelp, SectionDef, StepDef, VerseRange } from './types';

export { replaySeed };

/** A section of the app-made content model: it has steps and none lists fills. */
export function isMadeSection(sec: SectionDef): boolean {
  return !!sec.steps?.length && sec.steps.every((s) => s.fill.length === 0);
}

/** Titles of a badge's steps in one section, by step key. */
function stepTitleMap(b: ExploreBadge, section: string): Record<string, string> {
  const out: Record<string, string> = {};
  const prefix = `${section}/`;
  for (const [k, v] of Object.entries(b.strings.steps)) if (k.startsWith(prefix) && v.title) out[k.slice(prefix.length)] = v.title;
  return out;
}

/** What the makers read for one section: its text, list, catalog, quotes, people and prompts. */
export async function makeEnvFor(h: RunHost, b: ExploreBadge, sec: SectionDef, content: SectionContent | null): Promise<MakeEnv> {
  const catalog: BadgeCatalog | null = await h.catalog(b.def.key).catch(() => null);
  return {
    badge: b, section: sec, text: h.text, translation: h.translation(), bibleUuid: h.bibleUuid(), formsFallback: h.formsFallback(),
    ...(content?.list ? { list: content.list } : {}), ...(catalog ? { catalog } : {}), quotes: content?.quotes ?? [], people: b.strings.people,
    stepTitles: stepTitleMap(b, sec.key), sectionTitles: sectionTitleMap(b), prompts: h.prompts(), bookName: (n) => h.bookName(n),
    ...(h.smallWords() ? { smallWords: h.smallWords()! } : {}), lang: h.language,
  };
}

/** The step as the makers want it: the recipe from the module, else from the section's content. */
export function makeStepOf(step: StepDef, content: SectionContent | null): MakeStep {
  const recipe = step.recipe ?? content?.steps.find((s) => s.key === step.key)?.recipe;
  return { key: step.key, stage: step.stage, ranges: step.ranges, ...(recipe ? { recipe } : {}) };
}

/**
 * Questions already made in this section by other steps: their ids count against the caps (verse, answer, line).
 * A normal run excludes the earlier steps; a replay every other step.
 */
export function excludeFor(h: RunHost, badge: string, sec: SectionDef, step: StepDef, replay: boolean): string[] {
  const out: string[] = [];
  for (const s of sec.steps ?? []) {
    if (s.key === step.key || (!replay && s.sortOrder >= step.sortOrder)) continue;
    for (const id of h.progress.runs.get(stepKey(badge, sec.key, s.key))?.last ?? []) out.push(id);
  }
  return out;
}

/** About how many questions a made step has, for the size shown before it is played (`written` playable written ones). */
export function estimateStepQuestions(stage: StepDef['stage'], written: number): number {
  const made = Math.min(STEP.most, Math.max(written, Math.round(STEP.seconds / 26)));
  return Math.min(MAX_STEP_QUESTIONS, stage === 'check' ? Math.max(made, STEP.least + 1 + CHECK_REVIEW - 2) : made);
}

// ---------- rebuilding a made question from its stored id ----------

const HELPS = ['bank', 'letters', 'none', 'verse'];

/** What it takes to ask a made id's maker again: where it looked, and what it must land on. */
interface IdPlan { maker: MakerName; range: VerseRange[]; help?: BlankHelp; harder?: boolean; want?: Maker['want']; direct?: () => PlayQuestion | null }

/** The verses a made id is about, to ask its maker again: null for ids that cannot be rebuilt. */
function rangeOfId(m: Maker, id: string): IdPlan | null {
  const [name, a] = id.split('.') as [string, string | undefined];
  const rest = id.split('.').slice(2);
  const b = rest[0];
  if (!(MAKER_NAMES as readonly string[]).includes(name)) return null;
  const maker = name as MakerName;
  const verse = a && /^\d+$/.test(a) ? Number(a) : undefined;
  switch (maker) {
    case 'blanks': return verse !== undefined && b && HELPS.includes(b) ? { maker, range: [one(verse)], help: b as BlankHelp } : null;
    case 'pieces': case 'place': case 'next': return verse !== undefined ? { maker, range: [one(verse)] } : null;
    case 'name': return verse !== undefined && rest.length ? { maker, range: [one(verse)], want: { entry: rest.join('.') } } : null;
    case 'number': return verse !== undefined && rest.length ? { maker, range: [one(verse)], want: { number: rest.join('.') } } : null;
    case 'who_said': { const q = m.quotes.find((x) => x.key === a); return q ? { maker, range: [one(q.verseId)] } : null; }
    case 'tells': case 'which_verse': case 'before': {
      const line = m.list.find((e) => e.key === a);
      return line ? { maker, range: [{ start: m.anchorId(line), end: m.anchorId(line) }] } : null;
    }
    case 'after': {
      // `after.<line>.two` is the harder "two after".
      const line = m.list.find((e) => e.key === a);
      return line ? { maker, range: [{ start: m.anchorId(line), end: m.anchorId(line) }], ...(b === 'two' ? { harder: true } : {}) } : null;
    }
    case 'first': case 'last': {
      const line = m.list.find((e) => e.key === a);
      return line ? { maker, range: [{ start: m.anchorId(line), end: m.anchorId(line) }], want: { line: line.key } } : null;
    }
    case 'order': {
      const lines = (a ?? '').split('-').map((k) => m.list.find((e) => e.key === k));
      return lines.length >= 3 && lines.every((x) => !!x) ? { maker, range: [], direct: () => orderOf(m, lines as Line[]) } : null;
    }
    case 'verse_order': {
      const vs = (a ?? '').split('-').map((x) => (/^\d+$/.test(x) ? m.byId.get(Number(x)) : undefined));
      return vs.length >= 3 && vs.every((x) => !!x) ? { maker, range: [], direct: () => verseOrderOf(m, vs as Array<{ id: number }>) } : null;
    }
    default: return null;
  }
}

/**
 * Made questions rebuilt from ids (carry-ins, the missed ones of a review): the same id comes back or the id is left
 * out. `order`, `verse_order` and `odd` ids cannot be rebuilt. Skips ids in `skip`.
 */
export async function rebuildMade(h: RunHost, b: ExploreBadge, sec: SectionDef, content: SectionContent | null, ids: readonly string[], seed: number, o: { harder?: boolean; skip?: ReadonlySet<string> } = {}): Promise<PlayQuestion[]> {
  const todo = ids.filter((id) => id.includes('.') && !o.skip?.has(id));
  if (todo.length === 0) return [];
  const env = await makeEnvFor(h, b, sec, content);
  const store = new VerseStore(env.text, env.translation);
  await prepare(env, store, {});
  const out: PlayQuestion[] = [];
  for (const id of todo) {
    const m = new Maker(env, store, { seed: seedFrom(seed, hashId(id)), harder: o.harder || id.endsWith('.two') });
    const r = rangeOfId(m, id);
    if (!r) continue;
    m.startStep();
    if (r.want) m.want = r.want;
    const q = r.direct ? r.direct() : MAKERS[r.maker](m, r.range, r.help ?? 'bank');
    if (q && q.id === id) out.push(q);
  }
  return out;
}

/** Written ids and made ids as playable questions, in the order given (ids that cannot be made are left out). */
export async function questionsByIds(h: RunHost, b: ExploreBadge, sec: SectionDef, content: SectionContent, ids: readonly string[], seed: number, o: { harder?: boolean; skip?: ReadonlySet<string> } = {}): Promise<PlayQuestion[]> {
  const written = new Map(content.questions.map((q) => [q.key, q]));
  const w = await playWritten(h, ids.filter((id) => written.has(id) && !o.skip?.has(id)).map((id) => written.get(id)!).filter(isPlayableWritten), seedFrom(seed, 3), o.harder ? { typed: new Set(ids) } : {});
  const made = await rebuildMade(h, b, sec, content, ids, seedFrom(seed, 4), o);
  const by = new Map([...w, ...made].map((q) => [q.id, q]));
  return ids.map((id) => by.get(id)).filter((q): q is PlayQuestion => !!q);
}

// ---------- a step's made questions ----------

export interface MadeStepInput {
  seed: number;
  mode: 'normal' | 'replay' | 'testout';
  /** Playable written questions the step already has. */
  written: number;
  /** Room for made questions. */
  room: number;
  /** Replays: how many runs the step had (the replay seed counts them). */
  runs: number;
}

export async function madeForStep(h: RunHost, b: ExploreBadge, sec: SectionDef, step: StepDef, content: SectionContent | null, i: MadeStepInput): Promise<PlayQuestion[]> {
  if (i.room <= 0) return [];
  const env = await makeEnvFor(h, b, sec, content);
  const harder = i.mode !== 'normal';
  return makeForStep({
    ctx: env, step: makeStepOf(step, content), seed: i.mode === 'replay' ? replaySeed(i.seed, i.runs) : i.seed,
    exclude: excludeFor(h, b.def.key, sec, step, i.mode === 'replay'), count: i.room, written: i.written, harder,
  });
}

/**
 * The check's six questions from the section's earlier ones: missed ones first, then those of the earlier steps' last
 * runs, drawn by seed. Written and made, rebuilt from their ids.
 */
export async function checkReview(h: RunHost, b: ExploreBadge, sec: SectionDef, step: StepDef, content: SectionContent, own: ReadonlySet<string>, count: number, seed: number): Promise<PlayQuestion[]> {
  if (count <= 0) return [];
  const misses = sectionMisses(h, b.def.key, sec.key);
  const earlier = (sec.steps ?? []).filter((s) => s.key !== step.key).flatMap((s) => h.progress.runs.get(stepKey(b.def.key, sec.key, s.key))?.last ?? []);
  const writtenAll = content.questions.filter((q) => q.step !== step.key && !q.spare && isPlayableWritten(q)).map((q) => q.key);
  const rest = shuffled([...new Set([...earlier, ...writtenAll])].filter((id) => !misses.has(id) && !own.has(id)), mulberry32(seedFrom(seed, 31)));
  const order = [...[...misses.keys()].filter((id) => !own.has(id)), ...rest];
  const out: PlayQuestion[] = [];
  // Rebuild in slices so a long pool is not made whole.
  for (let at = 0; at < order.length && out.length < count; at += count * 2) {
    const got = await questionsByIds(h, b, sec, content, order.slice(at, at + count * 2), seedFrom(seed, 32, at), { skip: own });
    for (const q of got) if (out.length < count && !own.has(q.id) && !out.some((x) => x.id === q.id)) out.push(q);
  }
  return out;
}

// ---------- section reviews and badge stages ----------

/** One section review: missed questions first, written ones, then made ones of this review's third of the section. */
export async function drawMadeReview(h: RunHost, b: ExploreBadge, sec: SectionDef, content: SectionContent, o: { count: number; minutes: number; help: BlankHelp; seed: number; reviewNo: 1 | 2 | 3; harderFirst: boolean }): Promise<PlayQuestion[]> {
  const misses = sectionMisses(h, b.def.key, sec.key);
  const written = content.questions.filter((q) => !q.spare && isPlayableWritten(q));
  const wantWritten = Math.min(Math.round(o.count * 0.2), written.length);
  const picked = pickReviewQuestions({
    pool: written.map((q) => ({ id: q.key, tier: q.tier, harder: hasHarder(q) })), misses: new Set([...misses.keys()]), reviewNo: o.reviewNo, count: wantWritten,
  });
  const byKey = new Map<string, WrittenQuestion>(written.map((q) => [q.key, q]));
  const chosen = picked.map((k) => byKey.get(k)!);
  const out = await playWritten(h, chosen, o.seed, o.harderFirst ? { typed: new Set(chosen.filter(hasHarder).map((q) => q.key)) } : {});
  const taken = new Set(out.map((q) => q.id));
  // Some ids cannot come back (a changed list or Bible): ask for a few more and keep the first two that do.
  const missed = await rebuildMade(h, b, sec, content, [...misses.keys()].filter((id) => id.includes('.')).slice(0, 6), seedFrom(o.seed, 6), { harder: o.harderFirst });
  let back = 0;
  for (const q of missed) if (back < 2 && !taken.has(q.id)) { out.push(q); taken.add(q.id); back++; }
  const env = await makeEnvFor(h, b, sec, content);
  const made = await makeSectionReview({
    ctx: env, seed: o.seed, part: (o.reviewNo - 1) as 0 | 1 | 2, exclude: [...taken], seconds: o.minutes * 60, count: Math.max(0, o.count - out.length), help: o.help, harder: o.harderFirst,
  });
  for (const q of made) if (!taken.has(q.id)) { out.push(q); taken.add(q.id); }
  return shuffled(out, mulberry32(seedFrom(o.seed, 5)));
}

/** The section a question of a stage is about: by its first verse, else by the section key an id carries. */
export function sectionOfQuestion(q: PlayQuestion, sections: readonly SectionDef[]): string {
  const id = q.verses[0]?.start;
  const hit = id === undefined ? undefined : (sections.find((s) => !s.required && rangesContain(s.ranges, id)) ?? sections.find((s) => rangesContain(s.ranges, id)));
  if (hit) return hit.key;
  const prefix = /^[a-z_]+\.([^.:]+):/.exec(q.id)?.[1];
  return sections.find((s) => s.key === prefix)?.key ?? sections[0]!.key;
}

/** A badge stage's questions with the section each belongs to. */
export async function drawMadeStage(h: RunHost, b: ExploreBadge, sections: readonly SectionDef[], o: { mix: 'sections' | 'mixed' | 'book' | 'star'; minutes: number; help: BlankHelp; count: number; seed: number; part: 0 | 1 | 2 }): Promise<Array<{ q: PlayQuestion; section: string }>> {
  const envs: MakeEnv[] = [];
  for (const s of sections) envs.push(await makeEnvFor(h, b, s, await h.sectionContent(b.def.key, s.key)));
  const qs = await makeBadgeReview({
    stage: o.mix === 'star' ? 'mixed' : o.mix, sections: envs, seed: o.seed, seconds: o.minutes * 60, count: o.count, part: o.part, help: o.help,
  });
  return qs.map((q) => ({ q, section: sectionOfQuestion(q, sections) }));
}
