/**
 * `slips`: a key verse cut into slips of paper, to be put back together. Up to `single` words a slip is one word;
 * a longer verse is cut into phrases of about `words` words, 6 to 10 slips (a very long verse may have 12). Hand-made cuts
 * (`SectionBlanks.slips`) win over the rule. The cutting is pure: `cutSlips`.
 */
import type { SlipsPlay } from '../play';
import { rangesContain } from '../ranges';
import type { SlipSize, VerseRange } from '../types';
import { fold } from './lex';
import type { Maker } from './maker';
import { richOf } from './rich';
import type { Verse } from './rich';
import { countWords, one } from './shared';

export const DEFAULT_SLIPS: SlipSize = { single: 12, words: 4 };
/** Longer verses are not cut into slips. */
export const SLIPS_MAX_WORDS = 45;
const MIN_SLIPS = 6, MAX_SLIPS = 10, MAX_SLIPS_LONG = 12;

/** A slip never ends in one of these: articles, prepositions, conjunctions, determiners and modal verbs. */
const NO_END = new Set(('of the a an and or nor but for to in on at by with from unto upon into onto that which who whom whose if as than my thy his her their our your its this these those not so yet then shall will would should may might must can could be at').split(' '));
/** Words a phrase begins with. */
const NATURAL = new Set(('and that which who unto in of for to with from shall upon but nor or because when as by on at into through then thus if until whom whose even so yet').split(' '));

const trimmed = (w: string): string => w.replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N}'\u2019]+$/u, '');
const lowerOf = (w: string): string => fold(trimmed(w)).replace(/'/g, '');
const endsClause = (w: string): boolean => /[,;:.?!][\u201d\u2019"')\]]*$/.test(w);

export interface CutOptions {
  size?: SlipSize;
  /** Hand-made cuts: the places of the words that begin a new slip (the first word is left out). */
  cuts?: readonly number[];
  /** Small words of the language: a capital on one of them mid-verse is not a name. */
  small?: ReadonlySet<string>;
  /** Words known as names from the rest of the text (folded): they keep the capital at a sentence start. */
  names?: ReadonlySet<string>;
  /** 1 or 2: the second asks for a slightly larger phrase. */
  variant?: number;
}

/** The slips of one word: no punctuation around them, lower case unless a name, "I", "O" or the divine name. */
function singles(ws: readonly string[], small?: ReadonlySet<string>, known?: ReadonlySet<string>): string[] {
  const names = new Set<string>(known);
  ws.forEach((w, i) => { if (i > 0 && !endsClause(ws[i - 1]!) && /^\p{Lu}/u.test(trimmed(w))) names.add(lowerOf(w)); });
  const out: string[] = [];
  ws.forEach((w, i) => {
    const core = trimmed(w);
    if (!core) return;
    const upper = /^\p{Lu}/u.test(core);
    const sentenceStart = i === 0 || endsClause(ws[i - 1]!);
    if (/^(LORD|GOD|JEHOVAH|YAHWEH)$/.test(core)) { out.push(core[0]! + core.slice(1).toLowerCase()); return; }
    if (core === 'I' || core === 'O' || /^I['\u2019]/.test(core)) { out.push(core); return; }
    if (!upper) { out.push(core); return; }
    const key = lowerOf(w);
    const common = !!small?.has(key);
    // A capital after a comma is a name unless the word is a small one; at a sentence start only a name known from inside the verse keeps it.
    const name = sentenceStart ? names.has(key) && !common : !common;
    out.push(name ? core : core[0]!.toLowerCase() + core.slice(1));
  });
  return out;
}

/** Cut one clause of words into slips of at most `target` words, at natural phrase starts where it can. */
function splitClause(c: readonly string[], target: number): string[][] {
  if (c.length <= target) return [[...c]];
  const maxFirst = Math.min(target, c.length - 2);
  let best = -1, bestScore = -Infinity;
  for (let p = 2; p <= maxFirst; p++) {
    if (NO_END.has(lowerOf(c[p - 1]!))) continue;
    const score = -Math.abs(p - target) + (NATURAL.has(lowerOf(c[p]!)) ? 2 : 0);
    if (score > bestScore) { best = p; bestScore = score; }
  }
  // Nothing up to the target: a slightly longer first slip; else the clause stays whole (a slip never ends on a small word).
  if (best < 0) for (let p = maxFirst + 1; p <= c.length - 2; p++) if (!NO_END.has(lowerOf(c[p - 1]!))) { best = p; break; }
  if (best < 0) return [[...c]];
  return [c.slice(0, best) as string[], ...splitClause(c.slice(best), target)];
}

/** The clauses of a verse: cut after , ; : . ? !, a clause of one word joins its neighbour. */
function clauses(ws: readonly string[]): string[][] {
  const out: string[][] = [];
  let cur: string[] = [];
  for (const w of ws) { cur.push(w); if (endsClause(w)) { out.push(cur); cur = []; } }
  if (cur.length) out.push(cur);
  for (let i = 0; i < out.length && out.length > 1; i++) {
    if (out[i]!.length !== 1) continue;
    if (i + 1 < out.length) out.splice(i, 2, [...out[i]!, ...out[i + 1]!]);
    else out.splice(i - 1, 2, [...out[i - 1]!, ...out[i]!]);
    i = -1;
  }
  return out;
}

function phrases(ws: readonly string[], size: SlipSize, variant: number): string[] {
  const long = ws.length > 40;
  const most = long ? MAX_SLIPS_LONG : MAX_SLIPS;
  let target = Math.max(2, size.words + (variant > 1 ? 1 : 0));
  const cut = (t: number): string[] => clauses(ws).flatMap((c) => splitClause(c, t)).map((s) => s.join(' '));
  let out = cut(target);
  // Too few slips: smaller phrases; too many: larger ones.
  for (let guard = 0; out.length < MIN_SLIPS && target > 2 && guard < 8; guard++) out = cut(--target);
  for (let guard = 0; out.length > most && target < ws.length && guard < 20; guard++) out = cut(++target);
  return out;
}

/**
 * The slips of a verse, in order, or null when it cannot be cut (one word, or no spaces between words). Genesis 12:3:
 * {And I will bless} {them that bless thee,} {and curse him} {that curseth thee:} {and in thee} {shall all families}
 * {of the earth} {be blessed.}
 */
export function cutSlips(text: string, o: CutOptions = {}): string[] | null {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!/\s/.test(t)) return null;
  const ws = t.split(' ');
  const size = o.size ?? DEFAULT_SLIPS;
  if (o.cuts?.length) {
    const cuts = [...new Set(o.cuts)].filter((c) => c > 0 && c < ws.length).sort((a, b) => a - b);
    const at = [0, ...cuts, ws.length];
    return at.slice(0, -1).map((s, i) => ws.slice(s, at[i + 1]).join(' '));
  }
  if (ws.length <= size.single) { const s = singles(ws, o.small, o.names); return s.length >= 2 ? s : null; }
  const out = phrases(ws, size, o.variant ?? 1);
  return out.length >= 2 ? out : null;
}

/** `slips.<verse>.<n>`, n = 1 or 2. */
export function slipsQ(m: Maker, range: readonly VerseRange[] | null, pool?: Verse[], variant?: number): SlipsPlay | null {
  const ask = m.prompt('slips');
  if (!ask) return null;
  const candidates = pool ?? m.in(range ?? []).filter((v) => rangesContain(m.env.section.keyVerses, v.id) && m.inPart(v.id) && m.room(v.id));
  const free = (id: number) => [1, 2].filter((n) => !m.used.has(`slips:${id}:${n}`));
  const order = pool ? candidates : [...candidates].sort((a, b) => free(b.id).length - free(a.id).length || ((m.shown.get(a.id) ?? 0) - (m.shown.get(b.id) ?? 0)));
  for (const v of order) {
    const src = m.source(v.id);
    if (!src || (m.stepContext.has(v.id) && !m.want) || !m.pickableIn(src) || countWords(src.verse.text) > SLIPS_MAX_WORDS) continue;
    for (const n of (variant ?? m.want?.variant) ? [(variant ?? m.want?.variant)!] : free(v.id)) {
      if (variant !== undefined && m.used.has(`slips:${v.id}:${n}`)) continue;
      const cuts = src.official ? m.env.fill?.blanks.slips?.[v.id] : undefined;
      if (cuts && cuts.length === 0) break;
      // A long verse outside the passage is cut by hand or not at all: cuts by rule read badly in long sentences.
      if (!cuts && src.official && !m.byId.has(v.id) && countWords(src.verse.text) > (m.env.slips ?? DEFAULT_SLIPS).single) break;
      const slips = cutSlips(src.verse.text, { size: m.env.slips ?? DEFAULT_SLIPS, ...(cuts ? { cuts } : {}), small: m.lx.small, names: m.names, variant: n });
      if (!slips) continue;
      m.used.add(`slips:${v.id}:${n}`);
      m.shown.set(v.id, (m.shown.get(v.id) ?? 0) + 1);
      m.stepShown.set(v.id, (m.stepShown.get(v.id) ?? 0) + 1);
      return {
        id: `slips.${v.id}.${n}`, kind: 'slips', form: 'slips', tier: 2, maker: 'slips', prompt: 'slips', ask, verses: [one(v.id)],
        slips, ref: m.refOf(v.id, src.label), text: richOf(src.verse), ...(m.harder ? { harder: true } : {}),
      };
    }
  }
  return null;
}
