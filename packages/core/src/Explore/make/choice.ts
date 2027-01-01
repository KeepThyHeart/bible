/** Made `place` and `who_said` questions (design section 2): choices about where a verse is, or who spoke. */
import { shuffled } from '../../Exercises/rng';
import { NEAR_DUPLICATE_JACCARD } from '../../Quiz/Practice/rules';
import { normalizeWords } from '../../Quiz/Practice/verseFilter';
import type { ChoicePlay, RichText } from '../play';
import { rangesContain } from '../ranges';
import type { VerseRange } from '../types';
import { hits as formHits } from './lex';
import { fold, words } from './lex';
import type { Maker } from './maker';
import { partRanges } from './outline';
import { excerptRich, plain, richOf } from './rich';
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

// ---------------------------------------------------------------------------------------------------------------
// The app-made content model (design-content.md section 2): synchronous, over the verses a `Maker` has loaded.

const NUMBER_WORDS = new Set('one two three four five six seven eight nine ten twelve'.split(' '));
/** Content words as stems (vow/vows, rebuild/rebuilding, Cain's/Cain), numbers included: what a title may give away. */
export function titleWords(m: Maker, text: string): string[] {
  // The divine names stand everywhere: sharing one of them tells nothing and hides nothing.
  return words(text).filter((w) => w.length > 2 && !/^(god|lord|lords|gods)$/.test(w) && (!m.lx.small.has(w) || NUMBER_WORDS.has(w)))
    .map((w) => (w.length > 4 ? w.replace(/(ings?|eth|ed|es|s|est|ing)$/, '') : w.replace(/s$/, '')));
}

/**
 * `place`: which part of the passage a verse is from. The parts are those of the outline, else the "know" steps, or
 * with `from: 'sections'` the badge's sections. Left out: verses alike to one in another part, and verses sharing two
 * words with their own title. At most twice per part. The nearest parts are the wrong choices; six titles when harder.
 */
export function placeQ(m: Maker, range: readonly VerseRange[], from: 'steps' | 'sections' = 'steps'): ChoicePlay | null {
  const outline = from === 'steps' ? partRanges(m) : [];
  const parts: Array<{ key: string; title: string; ranges: readonly VerseRange[] }> = from === 'sections'
    ? [...m.env.badge.def.sections].sort((a, b) => a.sortOrder - b.sortOrder).filter((x) => !x.required).map((x) => ({ key: x.key, title: m.env.sectionTitles?.[x.key] ?? '', ranges: x.ranges }))
    : outline.length >= 4 ? outline : [...(m.env.section.steps ?? [])].filter((x) => x.stage === 'know').sort((a, b) => a.sortOrder - b.sortOrder).map((x) => ({ key: x.key, title: m.env.stepTitles[x.key] ?? '', ranges: x.ranges }));
  const know = parts.filter((p) => p.title && parts.findIndex((q) => q.title === p.title) === parts.indexOf(p));
  if (from === 'steps' ? know.length < 4 : know.length < 3) return null;
  const wanted = m.harder ? 6 : 4;
  for (const v of m.pool(range, 'place', 9).filter((x) => !rangesContain(m.noPlace, x.id))) {
    const i = from === 'sections' ? know.findIndex((p) => p.key === m.env.section.key) : know.findIndex((p) => rangesContain(p.ranges, v.id));
    if (i < 0 || (m.answers.get(`place:${i}`) ?? 0) >= 2) continue;
    if (from === 'steps') {
      if (m.verses.some((x) => x.id !== v.id && !rangesContain(know[i]!.ranges, x.id) && m.lx.alike(x.text, v.text))) continue;
    }
    if (m.lx.content(know[i]!.title).filter((w) => m.lx.content(v.text).includes(w)).length >= 2) continue;
    const wrong = know.map((p, k) => ({ p, d: Math.abs(k - i) + m.rng() * 1.5 })).filter((x) => x.p !== know[i]).sort((a, b) => a.d - b.d).slice(0, wanted - 1).map((x) => x.p.title);
    if (wrong.length < wanted - 1 && wrong.length < 3) continue;
    // A title that alone shares a word with the verse gives the answer away.
    const vwords = titleWords(m, v.text);
    const shared = (t: string) => titleWords(m, t).filter((w) => vwords.includes(w)).length;
    const mine = shared(know[i]!.title);
    if (mine > 0 && !wrong.some((t) => shared(t) >= mine)) continue;
    const shown = excerptRich(richOf(v), 0, 38);
    const q = m.choice({
      maker: 'place', kind: 'place', tier: 2, prompt: from === 'sections' ? 'place.sections' : 'place', id: `place.${v.id}`, verses: [v.id],
      right: { text: know[i]!.title }, wrong: wrong.map((text) => ({ text })), show: [{ id: v.id, text: plain(shown), rich: shown }],
    });
    if (!q) continue;
    m.answers.set(`place:${i}`, (m.answers.get(`place:${i}`) ?? 0) + 1); m.saw(v.id, 'place');
    return q;
  }
  return null;
}

/**
 * `who_said`: the spoken words, four people. The words must not name the speaker; the wrong choices are people who appear
 * within one chapter and are not named in the words. People carry the name they have at that point (Abram, later Abraham).
 * At most 3 times per speaker; once per section when only one person speaks in it.
 */
export function whoSaidQ(m: Maker, range: readonly VerseRange[]): ChoicePlay | null {
  const own = m.env.quotes ?? [];
  const alone = new Set(own.filter((q) => m.byId.has(q.verseId)).map((q) => q.speaker)).size < 2;
  if (alone && m.used.has('who_said')) return null;
  const nameAt = (k: string, at: number): string | undefined => {
    const e0 = m.entry(k);
    const root = m.root(e0 ?? { key: k });
    const named = m.entries.filter((e) => m.root(e) === root && e.name && e.verses.length)
      .map((e) => ({ n: e.name!, d: Math.min(...e.verses.map((id) => Math.abs(id - at))) + (e.same ? 0.5 : 0) })).sort((a, b) => a.d - b.d)[0]?.n;
    return named ?? m.env.people?.[k] ?? e0?.name;
  };
  const godName = m.env.people?.god ?? m.entry('god')?.name;
  const godEntry = m.entry('god');
  for (const q of shuffled(m.quotes.filter((x) => rangesContain(range, x.verseId) && m.inPart(x.key)), m.rng)) {
    const v = m.byId.get(q.verseId);
    const key = `said:${q.speaker}`;
    if (!m.want && ((m.stepShown.get(q.verseId) ?? 0) > 0 || m.stepPrinted.has(q.verseId))) continue; // the speaker may stand in it
    if (!v || !m.pickable(q.verseId) || m.used.has(`who:${q.verseId}`) || !m.room(q.verseId) || (m.answers.get(key) ?? 0) >= 3) continue;
    const speaker = nameAt(q.speaker, q.verseId);
    if (!speaker) continue;
    const said = q.whole ? v.text : q.texts[m.uuid];
    if (!said) continue;
    const me = m.root(m.entry(q.speaker) ?? { key: q.speaker });
    if (m.entries.some((e) => m.root(e) === me && formHits(e, said, m.uuid, m.tryAll).length)) continue; // it names its speaker
    const group = (k: string) => m.entries.filter((x) => m.root(x) === k);
    const mine = group(me);
    // Never a wrong speaker who is the right one under another name, or listed as kin of the right one (either way).
    const akin = (k: string) => group(k).some((x) => mine.some((r) => x.key === r.key || x.same === r.key || r.same === x.key || (x.kin ?? []).includes(r.key) || (r.kin ?? []).includes(x.key)));
    const near = m.entries.filter((e) => e.type === 'person' && !e.quiet && !e.same && e.key !== me && !akin(e.key)
      && !(q.speaker === 'god' && isAuthor(m, e, q.verseId))
      && e.verses.some((id) => Math.abs(Math.floor(id / 1000) - Math.floor(q.verseId / 1000)) <= 1)
      && !m.entries.some((x) => m.root(x) === e.key && formHits(x, said, m.uuid, m.tryAll).length));
    const pool = near.map((e) => ({ n: nameAt(e.key, q.verseId), r: (e.verses.includes(q.verseId) ? 0 : e.verses.some((id) => m.byId.has(id)) ? 0.6 : 1.4) + m.rng() }));
    const godNamed = godEntry ? formHits(godEntry, said, m.uuid, m.tryAll).length > 0 : false;
    if (q.speaker !== 'god' && godName && !godNamed && !akin('god')) pool.push({ n: godName, r: 0.8 });
    const wrong = [...new Set(pool.filter((x) => x.n && fold(x.n) !== fold(speaker)).sort((a, b) => a.r - b.r).map((x) => x.n!))].slice(0, 3);
    if (wrong.length < 3) continue;
    // Words in the verse's own styling when the whole verse is spoken; the spoken words alone are plain.
    const rich = q.whole ? excerptRich(richOf(v), 0, 38) : excerptRich([{ t: said }], 0, 38);
    const quoted = [{ t: '\u201c' }, ...trimQuote(rich), { t: '\u201d' }];
    const out = m.choice({
      maker: 'who_said', kind: 'who_said', tier: 1, prompt: 'who_said', id: `who_said.${q.key}`, verses: [q.verseId],
      right: { text: speaker }, wrong: wrong.map((text) => ({ text })), passage: quoted, capitalize: true,
    });
    if (!out) continue;
    m.used.add('who_said'); m.used.add(`who:${q.verseId}`); m.answers.set(key, (m.answers.get(key) ?? 0) + 1); m.saw(q.verseId, 'who_said');
    return out;
  }
  return null;
}

/** The person the book is named for (Amos in Amos): the one who writes down the LORD's words, never offered as their speaker. */
export function isAuthor(m: Maker, e: { key: string; name?: string }, verseId: number): boolean {
  const slug = m.env.catalog?.badge?.replace(/^kth\./, '');
  const book = m.env.bookName?.(Math.floor(verseId / 1000000));
  return (!!slug && e.key === slug) || (!!book && !!e.name && fold(e.name) === fold(book));
}

function trimQuote(r: RichText): RichText {
  const copy = r.map((x) => ({ ...x }));
  if (copy[0]) copy[0].t = copy[0].t.replace(/^[\u201c\u2018]+/, '');
  const l = copy[copy.length - 1];
  if (l) l.t = l.t.replace(/[\u201d\u2019:;,]+$/, '');
  return copy.filter((x) => x.t);
}
