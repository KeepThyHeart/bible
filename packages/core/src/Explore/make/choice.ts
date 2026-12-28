/** Made `place` and `who_said` questions (design section 2): choices about where a verse is, or who spoke. */
import { shuffled } from '../../Exercises/rng';
import { NEAR_DUPLICATE_JACCARD } from '../../Quiz/Practice/rules';
import { normalizeWords } from '../../Quiz/Practice/verseFilter';
import type { ChoicePlay } from '../play';
import { rangesContain } from '../ranges';
import type { VerseRange } from '../types';
import { capWords, chaptersFor, countWords, idsIn, keyFirst, one, sourceRanges } from './shared';
import type { MakeContext, MakeOptions, MakeSpec } from './types';

export const PLACE_MAX_WORDS = 40;
const PLACE_MIN_WORDS = 5;

const grams = (text: string): Set<string> => {
  const w = normalizeWords(text);
  const out = new Set<string>();
  if (w.length < 3) { if (w.length) out.add(w.join(' ')); return out; }
  for (let i = 0; i + 2 < w.length; i++) out.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
  return out;
};
export function similarity(a: string, b: string): number {
  const x = grams(a);
  const y = grams(b);
  let inter = 0;
  for (const g of x) if (y.has(g)) inter++;
  const union = x.size + y.size - inter;
  return union === 0 ? 0 : inter / union;
}

interface Part { key: string; title: string; ranges: VerseRange[] }

/** The parts a verse may belong to, with titles; parts without a title are left out. */
function partsOf(ctx: MakeContext, from: 'steps' | 'sections'): Part[] {
  if (from === 'sections') {
    return [...ctx.badge.def.sections].sort((a, b) => a.sortOrder - b.sortOrder)
      .map((s) => ({ key: s.key, title: ctx.sectionTitles?.[s.key] ?? '', ranges: s.ranges })).filter((p) => p.title);
  }
  return [...(ctx.section.steps ?? [])].filter((s) => s.stage === 'know').sort((a, b) => a.sortOrder - b.sortOrder)
    .map((s) => ({ key: s.key, title: ctx.stepTitles[s.key] ?? '', ranges: s.ranges })).filter((p) => p.title);
}

export async function makePlace(ctx: MakeContext, spec: MakeSpec, opts: MakeOptions = {}): Promise<ChoicePlay | null> {
  const from = opts.choicesFrom ?? 'steps';
  const parts = partsOf(ctx, from);
  const wanted = opts.harder ? 6 : 4;
  // Titles must differ, or two choices would fit.
  const distinct = parts.filter((p, i) => parts.findIndex((q) => q.title === p.title) === i);
  if (distinct.length < 3) return null;
  const chapters = chaptersFor(ctx);
  const ids = idsIn(sourceRanges(ctx, spec)).filter((id) => !ctx.used.has(`place:${id}`));
  for (const id of keyFirst(ctx, ids, ctx.rng)) {
    const owners = distinct.filter((p) => rangesContain(p.ranges, id));
    if (owners.length !== 1) continue; // lies in no part, or in two
    const right = owners[0]!;
    const v = await chapters.verse(id);
    if (!v || countWords(v.text) < PLACE_MIN_WORDS) continue;
    // Wrong choices: the nearest parts first (neighbours in order).
    const at = distinct.indexOf(right);
    const near = distinct.filter((p) => p !== right).sort((a, b) => Math.abs(distinct.indexOf(a) - at) - Math.abs(distinct.indexOf(b) - at));
    const wrong = near.slice(0, wanted - 1);
    // A verse that nearly repeats one of the wrong parts could fit there too.
    let repeats = false;
    for (const p of wrong) {
      for (const other of idsIn(p.ranges).slice(0, 200)) {
        const ov = await chapters.verse(other);
        if (ov && similarity(v.text, ov.text) >= NEAR_DUPLICATE_JACCARD) { repeats = true; break; }
      }
      if (repeats) break;
    }
    if (repeats) continue;
    const choices = shuffled([right.title, ...wrong.map((p) => p.title)], ctx.rng);
    ctx.used.add(`place:${id}`);
    return {
      id: `place.${id}`, kind: 'place', form: 'choice', tier: opts.harder ? 2 : 1, verses: [one(id)],
      ask: from === 'sections' ? 'Which section is this verse from?' : 'Which part is this verse from?',
      show: [{ id, text: capWords(v.text, PLACE_MAX_WORDS) }],
      choices, correct: choices.indexOf(right.title), ...(opts.harder ? { harder: true } : {}),
    };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------

const WHO_MAX_WORDS = 40;

export async function makeWhoSaid(ctx: MakeContext, _spec: MakeSpec, opts: MakeOptions = {}): Promise<ChoicePlay | null> {
  const named = (speaker: string) => Boolean(ctx.people[speaker]?.trim());
  const own = ctx.quotes.filter((q) => named(q.speaker));
  const rest = (ctx.badgeQuotes ?? []).filter((q) => named(q.speaker) && !own.some((o) => o.key === q.key));
  const speakers = [...new Set([...own, ...rest].map((q) => q.speaker))];
  if (speakers.length < 2) return null;
  const chapters = chaptersFor(ctx);
  for (const group of [shuffled(own, ctx.rng), shuffled(rest, ctx.rng)]) {
    for (const q of group) {
      if (ctx.used.has(`who_said:${q.key}`)) continue;
      let text: string | undefined = q.texts[ctx.bibleUuid];
      if (!text && q.whole) text = (await chapters.verse(q.verseId))?.text;
      if (!text?.trim()) continue;
      const name = ctx.people[q.speaker]!.trim();
      // Others of the same story: this section's speakers first, then the badge's.
      const order = [...new Set([...own, ...rest].map((x) => x.speaker))].filter((s) => s !== q.speaker);
      const ownFirst = [...shuffled(order.filter((s) => own.some((o) => o.speaker === s)), ctx.rng), ...shuffled(order.filter((s) => !own.some((o) => o.speaker === s)), ctx.rng)];
      const names = [...new Set(ownFirst.map((s) => ctx.people[s]!.trim()).filter((n) => n !== name))].slice(0, (opts.harder ? 6 : 4) - 1);
      if (names.length < 1) continue;
      const choices = shuffled([name, ...names], ctx.rng);
      ctx.used.add(`who_said:${q.key}`);
      return {
        id: `who_said.${q.key}`, kind: 'who_said', form: 'choice', tier: 2, verses: [one(q.verseId)],
        ask: 'Who said this?', show: [{ id: q.verseId, text: capWords(text, WHO_MAX_WORDS) }],
        choices, correct: choices.indexOf(name), ...(opts.harder ? { harder: true } : {}),
      };
    }
  }
  return null;
}
