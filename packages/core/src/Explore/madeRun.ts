/**
 * The app-made content model inside the runs (design-content.md): a section whose steps list no fills gets its made
 * questions from `make/makeForStep`, its reviews from `makeSectionReview` and its badge stages from `makeBadgeReview`.
 * Everything here is deterministic for the same seed and the same stored progress, so a resumed run asks the same
 * questions with the same ids. Sections of older modules (steps with `fill`) keep the old path in `stepRun.ts`.
 */
import { mulberry32, seedFrom, shuffled } from '../Exercises/rng';
import { sortsOf } from './content';
import type { BadgeCatalog, ExploreBadge, SectionContent, WrittenQuestion } from './content';
import { MAKERS, Maker, STEP_MOST, makeBadgeReview, makeForStep, makeSectionReview, prepare, replaySeed, storesFor } from './make';
import type { MakeEnv, MakeStep, MakerName } from './make';
import { orderOf } from './make/list';
import { partLines, partQ } from './make/outline';
import type { Line } from './make/maker';
import { blanksQ } from './make/blanks';
import { furthestOf } from './make/furthest';
import { verseOrderOf } from './make/order';
import { slipsQ } from './make/slips';
import { sortOf } from './make/sort';
import { one } from './make/shared';
import { pickReviewQuestions } from './pacing';
import type { PlayQuestion } from './play';
import { rangesContain } from './ranges';
import { hasHarder, isPlayableWritten, playWritten, sectionMisses, sectionTitleMap } from './runSupport';
import type { RunHost } from './runSupport';
import { MAKER_NAMES } from './make/env';
import { MAX_STEP_QUESTIONS, orderQuestions } from './steps';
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
  // The official version of the language, when it is installed; else blanks are made from the open version.
  const official = content?.blanks ? h.officialBible(content.blanks.bibleUuid) : null;
  return {
    badge: b, section: sec, text: h.text, translation: h.translation(), bibleUuid: h.bibleUuid(), formsFallback: h.formsFallback(),
    ...(content?.list ? { list: content.list } : {}), ...(catalog ? { catalog } : {}), quotes: content?.quotes ?? [], people: b.strings.people,
    stepTitles: stepTitleMap(b, sec.key), sectionTitles: sectionTitleMap(b), prompts: h.prompts(), bookName: (n) => h.bookName(n),
    ...(h.smallWords() ? { smallWords: h.smallWords()! } : {}), lang: h.language,
    ...(content?.topics ? { topics: content.topics } : {}), sorts: sortsOf(content),
    ...(content?.blanks && official ? { fill: { translation: official.translation, label: official.label || content.blanks.bible, uuid: content.blanks.bibleUuid, blanks: content.blanks } } : {}),
    versionLabel: h.versionLabel(), ...(b.def.slips ? { slips: b.def.slips } : {}),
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
  return Math.min(MAX_STEP_QUESTIONS, Math.max(written, STEP_MOST[stage]));
}

// ---------- rebuilding a made question from its stored id ----------

/**
 * Can a stored made id still be made at all? A check of its shape and of what it names, with no text fetched: ids of makers
 * that no longer exist (`next`, `tells`, `name`, `blanks.<verse>.bank`, ...) and topics the content lacks say no.
 */
export function madeIdOk(content: SectionContent | null, sec?: Pick<SectionDef, 'noOrder'>): (id: string) => boolean {
  const topics = new Set((content?.topics ?? []).filter((t) => t.text).map((t) => t.key));
  const num = (x?: string) => !!x && /^\d+$/.test(x);
  const resting = new Set((content?.list?.items ?? []).filter((e) => e.unordered).map((e) => e.key));
  /** Verses that are not put in order (any more): see `Maker.noOrder`. */
  const unplaced = [...(sec?.noOrder ?? []), ...(content?.list?.items ?? []).filter((e) => e.unordered).map((e) => ({ start: e.verseStart, end: e.verseEnd }))];
  const cards = new Map<string, Set<string>>([['list', new Set((content?.list?.items ?? []).map((e) => e.key).filter((k) => !resting.has(k)))], ...sortsOf(content).map((s): [string, Set<string>] => [s.key, new Set(s.items.map((x) => x.key))])]);
  return (id) => {
    const p = id.split('.');
    switch (p[0]) {
      case 'blanks': return num(p[1]) && (((p[2] === 'tap' || p[2] === 'more') && /^[123]$/.test(p[3] ?? '') && p.length === 4) || ((p[2] === 'none' || p[2] === 'verse') && p.length === 3));
      case 'slips': return num(p[1]) && /^[12]$/.test(p[2] ?? '') && p.length === 3;
      case 'topic': return !!p[1] && topics.has(p[1]) && num(p[2]) && p.length === 3;
      case 'furthest': return /^\d+-\d+-\d+-\d+$/.test(p[1] ?? '') && p.length === 2;
      case 'order': return !!p[1] && p.length === 2 && !p[1].split('-').some((k) => resting.has(k));
      case 'verse_order': return !!p[1] && p.length === 2 && !p[1].split('-').some((x) => rangesContain(unplaced, Number(x)));
      case 'place': return num(p[1]) && p.length === 2;
      case 'who_said': return !!p[1] && p.length === 2;
      case 'number': return num(p[1]) && p.length >= 3;
      case 'part': return !!p[1] && p.length === 2;
      case 'sort': return !!p[1] && !!p[2] && p.length === 3 && p[2].split('-').every((k) => (p[1] === 'verses' ? num(k) : !!cards.get(p[1]!)?.has(k)));
      default: return false;
    }
  };
}

/** What it takes to ask a made id's maker again: where it looked, and what it must land on. */
interface IdPlan { maker: MakerName; range: VerseRange[]; help?: BlankHelp; harder?: boolean; want?: Maker['want']; direct?: () => PlayQuestion | null }

/** The verses a made id is about, to ask its maker again: null for ids that cannot be rebuilt (also ids of makers that no longer exist). */
function rangeOfId(m: Maker, id: string): IdPlan | null {
  const [name, a] = id.split('.') as [string, string | undefined];
  const rest = id.split('.').slice(2);
  const b = rest[0], c = rest[1];
  if (!(MAKER_NAMES as readonly string[]).includes(name)) return null;
  const maker = name as MakerName;
  const verse = a && /^\d+$/.test(a) ? Number(a) : undefined;
  switch (maker) {
    case 'blanks': {
      const v = verse === undefined ? undefined : m.store.get(verse);
      if (!v) return null;
      if ((b === 'tap' || b === 'more') && /^[123]$/.test(c ?? '') && rest.length === 2) return { maker, range: [one(v.id)], direct: () => blanksQ(m, null, b, [v], Number(c)) };
      if ((b === 'none' || b === 'verse') && rest.length === 1) return { maker, range: [one(v.id)], direct: () => blanksQ(m, null, b, [v], 1) };
      return null;
    }
    case 'slips': {
      const v = verse === undefined ? undefined : m.store.get(verse);
      return v && /^[12]$/.test(b ?? '') && rest.length === 1 ? { maker, range: [one(v.id)], direct: () => slipsQ(m, null, [v], Number(b)) } : null;
    }
    case 'topic': {
      const v = b && /^\d+$/.test(b) ? Number(b) : undefined;
      return a && v !== undefined && m.env.topics?.some((t) => t.key === a && t.text) ? { maker, range: [one(v)], want: { topic: { key: a, verse: v } } } : null;
    }
    case 'furthest': {
      const ids = (a ?? '').split('-').map((x) => (/^\d+$/.test(x) ? Number(x) : NaN));
      return ids.length === 4 && ids.every(Number.isFinite) && rest.length === 0 ? { maker, range: [], direct: () => furthestOf(m, ids) } : null;
    }
    case 'place': return verse !== undefined ? { maker, range: [one(verse)] } : null;
    case 'number': return verse !== undefined && rest.length ? { maker, range: [one(verse)], want: { number: rest.join('.') } } : null;
    case 'who_said': { const q = m.quotes.find((x) => x.key === a); return q ? { maker, range: [one(q.verseId)] } : null; }
    case 'order': {
      const all = [...m.list, ...partLines(m)];
      const lines = (a ?? '').split('-').map((k) => all.find((e) => e.key === k));
      // A line taken out of the order since then is not asked there again.
      return lines.length >= 3 && lines.every((x) => !!x && !x.unordered) ? { maker, range: [], direct: () => orderOf(m, lines as Line[]) } : null;
    }
    case 'sort': return a && b && rest.length === 1 ? { maker, range: [], direct: () => sortOf(m, a, b.split('-')) } : null;
    case 'part': return a ? { maker, range: [], direct: () => partQ(m, a) } : null;
    case 'verse_order': {
      // The same for a verse.
      if ((a ?? '').split('-').some((x) => rangesContain(m.noOrder, Number(x)))) return null;
      const vs = (a ?? '').split('-').map((x) => (/^\d+$/.test(x) ? m.byId.get(Number(x)) : undefined));
      return vs.length >= 3 && vs.every((x) => !!x) ? { maker, range: [], direct: () => verseOrderOf(m, vs as Array<{ id: number }>) } : null;
    }
    default: return null;
  }
}

/**
 * Made questions rebuilt from ids (carry-ins, the missed ones of a review): the same id comes back or the id is left
 * out. Ids of makers that no longer exist, and ids whose verses or lines cannot be had, are left out. Skips ids in `skip`.
 */
export async function rebuildMade(h: RunHost, b: ExploreBadge, sec: SectionDef, content: SectionContent | null, ids: readonly string[], seed: number, o: { harder?: boolean; skip?: ReadonlySet<string> } = {}): Promise<PlayQuestion[]> {
  const todo = ids.filter((id) => id.includes('.') && !o.skip?.has(id));
  if (todo.length === 0) return [];
  const env = await makeEnvFor(h, b, sec, content);
  const { store, fillStore } = storesFor(env);
  await prepare(env, store, { connected: true }, fillStore);
  const out: PlayQuestion[] = [];
  for (const id of todo) {
    const m = new Maker(env, store, { seed: seedFrom(seed, hashId(id)), harder: o.harder, fillStore });
    const r = rangeOfId(m, id);
    if (!r) continue;
    m.startStep();
    if (r.want) m.want = r.want;
    const q = r.direct ? r.direct() : MAKERS[r.maker](m, r.range, r.help ?? 'tap');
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
  /** Ids already in this run (the Review's missed questions). */
  avoid?: readonly string[];
}

export async function madeForStep(h: RunHost, b: ExploreBadge, sec: SectionDef, step: StepDef, content: SectionContent | null, i: MadeStepInput): Promise<PlayQuestion[]> {
  if (i.room <= 0) return [];
  const env = await makeEnvFor(h, b, sec, content);
  const harder = i.mode !== 'normal';
  const told = (content?.questions ?? []).filter((q) => q.step === step.key && q.kind === 'choice' && !q.spare).flatMap((q) => [...q.data.verses, ...(q.data.show && step.stage === 'connect' ? [q.data.show] : [])]);
  return makeForStep({
    ctx: env, step: makeStepOf(step, content), seed: i.mode === 'replay' ? replaySeed(i.seed, i.runs) : i.seed,
    exclude: [...excludeFor(h, b.def.key, sec, step, i.mode === 'replay'), ...(i.avoid ?? [])], count: i.room, written: i.written, told, harder,
  });
}

/** Most missed questions one Review takes up; the rest wait for the section reviews. */
export const REVIEW_MISSES = 15;

/** The Review's first part: the section's missed questions that are not settled yet, the worst first. */
export async function missedForReview(h: RunHost, b: ExploreBadge, sec: SectionDef, step: StepDef, content: SectionContent, seed: number): Promise<PlayQuestion[]> {
  const own = new Set(content.questions.filter((q) => q.step === step.key).map((q) => q.key));
  const ids = rankedMisses(sectionMisses(h, b.def.key, sec.key)).filter((id) => !own.has(id) && askable(content)(id)).slice(0, REVIEW_MISSES);
  return questionsByIds(h, b, sec, content, ids, seedFrom(seed, 32));
}

/**
 * The questions of a run in the order they are asked. The outline builds from the whole to the parts, so it keeps its order
 * (the parts, then the written matches, then the rest); so do the order questions a short section starts with. The Review asks what was missed first. Everything
 * else is mixed by the composer's rules.
 */
export function arrangeStep(step: Pick<StepDef, 'stage' | 'recipe'>, q: { written: PlayQuestion[]; made: PlayQuestion[]; missed: PlayQuestion[] }, seed: number): PlayQuestion[] {
  if (step.stage === 'outline') {
    const parts = q.made.filter((x) => /^order\.g\d/.test(x.id));
    return [...parts, ...q.written, ...q.made.filter((x) => !parts.includes(x))];
  }
  if (step.stage === 'know' && step.recipe === 'whole') {
    const isOrder = (x: PlayQuestion) => x.maker === 'order';
    return [...q.made.filter(isOrder), ...orderQuestions([...q.written, ...q.made.filter((x) => !isOrder(x))], seed)];
  }
  if (step.stage === 'verses') {
    // The letters of every verse first, then the whole verses from slips.
    const slips = (x: PlayQuestion) => x.form === 'slips';
    return [...orderQuestions([...q.written, ...q.made.filter((x) => !slips(x))], seed), ...orderQuestions(q.made.filter(slips), seedFrom(seed, 1))];
  }
  return [...orderQuestions(q.missed, seed), ...orderQuestions([...q.written, ...q.made], seedFrom(seed, 1))];
}

// ---------- section reviews and badge stages ----------

/** Misses of a section, the worst and the newest first. */
export function rankedMisses(misses: ReadonlyMap<string, { at: string; wrong: number; right: number }>): string[] {
  return [...misses.entries()].sort((a, c) => (c[1].wrong - c[1].right) - (a[1].wrong - a[1].right) || Date.parse(c[1].at) - Date.parse(a[1].at) || (a[0] < c[0] ? -1 : 1)).map(([id]) => id);
}

/** Ids that can still be asked: a written question of the section, or a made one of a kind that exists. */
export function askable(content: SectionContent): (id: string) => boolean {
  const written = new Set(content.questions.map((q) => q.key)), made = madeIdOk(content);
  return (id) => (id.includes('.') ? made(id) : written.has(id));
}

/** Share of a section review that missed questions may fill (all of them, up to this much). */
export const REVIEW_MISS_SHARE = 0.7;

/** One section review: the missed questions first (all of them, up to most of the review), written ones, then made ones of this review's third of the section. */
export async function drawMadeReview(h: RunHost, b: ExploreBadge, sec: SectionDef, content: SectionContent, o: { count: number; minutes: number; help: BlankHelp; seed: number; reviewNo: 1 | 2 | 3; harderFirst: boolean }): Promise<PlayQuestion[]> {
  const misses = sectionMisses(h, b.def.key, sec.key);
  const written = content.questions.filter((q) => !q.spare && isPlayableWritten(q));
  const cap = Math.max(0, Math.ceil(o.count * REVIEW_MISS_SHARE));
  // Some ids cannot come back (a changed list, Bible or maker): ask for more than the cap and keep the first ones that do.
  const ranked = rankedMisses(misses).filter(askable(content));
  const back = cap > 0 ? await questionsByIds(h, b, sec, content, ranked.slice(0, cap * 2 + 4), seedFrom(o.seed, 6), { harder: o.harderFirst }) : [];
  const missed = back.slice(0, cap);
  const taken = new Set(missed.map((q) => q.id));
  const wantWritten = Math.max(0, Math.min(Math.round(o.count * 0.2), written.length) - missed.filter((q) => !q.id.includes('.')).length);
  const picked = pickReviewQuestions({
    pool: written.filter((q) => !taken.has(q.key)).map((q) => ({ id: q.key, tier: q.tier, harder: hasHarder(q) })), misses: new Set<string>(), reviewNo: o.reviewNo, count: wantWritten,
  });
  const byKey = new Map<string, WrittenQuestion>(written.map((q) => [q.key, q]));
  const chosen = picked.map((k) => byKey.get(k)!);
  const rest = await playWritten(h, chosen, o.seed, o.harderFirst ? { typed: new Set(chosen.filter(hasHarder).map((q) => q.key)) } : {});
  for (const q of rest) taken.add(q.id);
  const env = await makeEnvFor(h, b, sec, content);
  const made = await makeSectionReview({
    ctx: env, seed: o.seed, part: (o.reviewNo - 1) as 0 | 1 | 2, exclude: [...taken], seconds: o.minutes * 60, count: Math.max(0, o.count - missed.length - rest.length), help: o.help, harder: o.harderFirst,
  });
  for (const q of made) if (!taken.has(q.id)) { rest.push(q); taken.add(q.id); }
  return [...missed, ...shuffled(rest, mulberry32(seedFrom(o.seed, 5)))];
}

/** The section a question of a stage is about: by its first verse, else by the section key an id carries. */
export function sectionOfQuestion(q: PlayQuestion, sections: readonly SectionDef[]): string {
  const id = q.verses[0]?.start;
  const hit = id === undefined ? undefined : (sections.find((s) => !s.required && rangesContain(s.ranges, id)) ?? sections.find((s) => rangesContain(s.ranges, id)));
  if (hit) return hit.key;
  const prefix = /^[a-z_]+\.([^.:]+):/.exec(q.id)?.[1];
  return sections.find((s) => s.key === prefix)?.key ?? sections[0]!.key;
}

/** Share of a badge review that missed questions may fill. */
export const STAGE_MISS_SHARE = 0.34;

/** A badge stage's questions with the section each belongs to: what is still unsettled first, then a mixed sample. */
export async function drawMadeStage(h: RunHost, b: ExploreBadge, sections: readonly SectionDef[], o: { mix: 'sections' | 'mixed' | 'book' | 'star'; minutes: number; help: BlankHelp; count: number; seed: number; part?: 0 | 1 | 2 }): Promise<Array<{ q: PlayQuestion; section: string }>> {
  const envs: MakeEnv[] = [];
  const missed: Array<{ q: PlayQuestion; section: string }> = [];
  const cap = Math.ceil(o.count * STAGE_MISS_SHARE), each = Math.max(1, Math.ceil(cap / Math.max(1, sections.length)));
  for (const s of sections) {
    const content = await h.sectionContent(b.def.key, s.key);
    envs.push(await makeEnvFor(h, b, s, content));
    if (!content) continue;
    const ids = rankedMisses(sectionMisses(h, b.def.key, s.key)).filter(askable(content)).slice(0, each * 2);
    for (const q of (await questionsByIds(h, b, s, content, ids, seedFrom(o.seed, 6))).slice(0, each)) missed.push({ q, section: s.key });
  }
  const first = missed.slice(0, cap);
  const qs = await makeBadgeReview({
    stage: o.mix === 'star' ? 'mixed' : o.mix, sections: envs, seed: o.seed, seconds: o.minutes * 60, count: o.count - first.length, ...(o.part !== undefined ? { part: o.part } : {}), help: o.help,
    exclude: first.map((x) => `${x.section}/${x.q.id}`),
  });
  return [...first, ...qs.map((q) => ({ q, section: sectionOfQuestion(q, sections) }))];
}
