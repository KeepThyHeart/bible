/** Made `blanks` questions (design section 2): a verse with words hidden, helped by a bank, first letters, nothing, or the whole verse. */
import { mulberry32, seedFrom, shuffled, weightedPick } from '../../Exercises/rng';
import type { Rng } from '../../Exercises/rng';
import { normalizeWord } from '../../Exercises/words';
import { tokens, wordKey } from '../../Quiz/Practice/textSplit';
import type { Token } from '../../Quiz/Practice/textSplit';
import type { BlanksPlay, BlankToken, ShownVerse } from '../play';
import type { BlankMark } from '../content';
import { rangesContain } from '../ranges';
import { Lexicon, fold, words } from './lex';
import type { BlankHelp, VerseId, VerseRange } from '../types';
import type { Maker, Source } from './maker';
import { richOf } from './rich';
import type { Verse } from './rich';
import { chaptersFor, countWords, idsIn, keyFirst, one, sourceRanges } from './shared';
import type { MakeContext, MakeSpec } from './types';

export const BLANK_MIN_WORDS = 6;
export const VERSE_HELP_MAX_WORDS = 25;
/** Never more than this many hidden words side by side (the `verse` help hides every word and is exempt). */
export const MAX_BLANK_RUN = 2;
const BANK_EXTRAS = 2;

/** Function words (English): hidden rarely. Other languages weigh by length only. */
const FUNCTION_WORDS = new Set(('a all am an and any are art as at be been but by can did do doth down for from had has hast hath have he her here him his how i if in into is it its me mine my no nor not o of on or our out shall she should so some such than that the thee their them then there these they thine this those thou thy to unto up upon us was we were what when which who whom will with would ye yet you your').split(' '));

function weightOf(word: string): number {
  const n = normalizeWord(word);
  if (n === '') return 0;
  if (n.length <= 2 || FUNCTION_WORDS.has(n)) return 1;
  return n.length >= 6 ? 5 : 3;
}

/** Hidden words of a help level: bank 3-5; typed helps about a third of the verse, 3-7. */
export function blankCount(help: BlankHelp, words: number, rng: Rng): number {
  help = legacyHelp(help);
  if (help === 'verse') return words;
  if (help === 'bank') return Math.min(words - 1, 3 + Math.floor(rng() * 3));
  return Math.min(words - 1, Math.max(3, Math.min(7, Math.round(words * 0.35))));
}

/**
 * Choose `n` of the blankable words (indices into `toks`), weighted to content words, never more than two in a row.
 * Words in `avoid` (compared as `wordKey`) are used only when nothing else fits.
 */
export function pickHidden(toks: readonly Token[], n: number, rng: Rng, avoid: ReadonlySet<string> = new Set()): number[] {
  const cand = toks.map((t, i) => (t.word ? i : -1)).filter((i) => i >= 0);
  const chosen = new Set<number>();
  const run = (slot: number): number => {
    let r = 1;
    for (let i = slot - 1; i >= 0 && chosen.has(cand[i]!); i--) r++;
    for (let i = slot + 1; i < cand.length && chosen.has(cand[i]!); i++) r++;
    return r;
  };
  for (const pass of [0, 1]) {
    const live = cand.map((i) => {
      const w = weightOf(toks[i]!.word!);
      if (chosen.has(i)) return 0;
      return avoid.has(wordKey(toks[i]!.word!)) === (pass === 1) ? w : 0;
    });
    if (pass === 1 && avoid.size === 0) break;
    while (chosen.size < n) {
      const slot = weightedPick(live, rng);
      if (slot < 0) break;
      live[slot] = 0;
      if (run(slot) > MAX_BLANK_RUN) continue;
      chosen.add(cand[slot]!);
    }
  }
  return [...chosen].sort((a, b) => a - b);
}

/** Tokens where every word is blankable (the `verse` help hides each word, short ones too). */
function everyWordTokens(text: string): Token[] {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!/\s/.test(t)) return tokens(t);
  const out: Token[] = [];
  for (const piece of t.split(/(\s+)/)) {
    if (!piece) continue;
    if (/^\s+$/.test(piece)) { out.push({ text: piece }); continue; }
    const m = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}'\u2019]*)$/u.exec(piece);
    const [, pre = '', word = '', post = ''] = m ?? [];
    if (!word) { out.push({ text: piece }); continue; }
    if (pre) out.push({ text: pre });
    out.push({ text: word, word });
    if (post) out.push({ text: post });
  }
  return out;
}

function assemble(toks: readonly Token[], hidden: readonly number[]): { tokens: BlankToken[]; blanks: string[] } {
  const set = new Set(hidden);
  const blanks: string[] = [];
  const out: BlankToken[] = toks.map((t, i) => (set.has(i) ? { blank: blanks.push(t.word!) - 1 } : { text: t.text }));
  return { tokens: out, blanks };
}

const TIER: Record<BlankHelp, number> = { bank: 1, tap: 1, letters: 2, more: 2, none: 3, verse: 3 };

/** Old stage data says `bank` and `letters`: they are `tap` and `more` now. */
export const normHelp = (h: BlankHelp | undefined): BlankHelp => (h === undefined || h === 'bank' ? 'tap' : h === 'letters' ? 'more' : h);
/** The older modules' forms (word bank, first letters) for a help of the new model. */
const legacyHelp = (h: BlankHelp): BlankHelp => (h === 'tap' ? 'bank' : h === 'more' ? 'letters' : h);

/** The id of a blanks question: `blanks.<verseId>`; with the help appended when that id is already taken in this run. */
export function blanksId(ctx: Pick<MakeContext, 'used'>, verseId: VerseId, help: BlankHelp): string {
  const plain = `blanks.${verseId}`;
  return ctx.used.has(plain) ? `${plain}.${help}` : plain;
}

export async function makeBlanks(ctx: MakeContext, spec: MakeSpec): Promise<BlanksPlay | null> {
  const help: BlankHelp = legacyHelp(spec.help ?? 'bank');
  const chapters = chaptersFor(ctx);
  const ids = idsIn(sourceRanges(ctx, spec)).filter((id) => !rangesContain(ctx.section.noBlank ?? [], id) && !ctx.used.has(`blanks:${id}:${help}`));
  for (const id of keyFirst(ctx, ids, ctx.rng)) {
    const v = await chapters.verse(id);
    if (!v) continue;
    const words = countWords(v.text);
    if (words < BLANK_MIN_WORDS || (help === 'verse' && words > VERSE_HELP_MAX_WORDS)) continue;
    const toks = help === 'verse' ? everyWordTokens(v.text) : tokens(v.text);
    const blankable = toks.filter((t) => t.word).length;
    if (blankable < 3) continue;
    const hidden = help === 'verse'
      ? toks.map((t, i) => (t.word ? i : -1)).filter((i) => i >= 0)
      : pickHidden(toks, blankCount(help, blankable, ctx.rng), ctx.rng);
    if (hidden.length < (help === 'bank' ? 3 : 1)) continue;
    const { tokens: out, blanks } = assemble(toks, hidden);
    let bank: string[] | undefined;
    if (help === 'bank') {
      const taken = new Set(blanks.map(wordKey));
      const extras: string[] = [];
      const add = (w: string) => {
        if (extras.length < BANK_EXTRAS && w.length >= 4 && !taken.has(wordKey(w))) { taken.add(wordKey(w)); extras.push(w); }
      };
      for (const x of shuffled((await chapters.chapterOf(id)).filter((x) => x.id !== id), ctx.rng)) {
        const ws = tokens(x.text).filter((t) => t.word).map((t) => t.word!);
        if (ws.length) add(ws[Math.floor(ctx.rng() * ws.length)]!);
      }
      for (const t of toks) if (t.word) add(t.word);
      bank = shuffled([...blanks, ...extras], ctx.rng);
    }
    const qid = blanksId(ctx, id, help);
    ctx.used.add(`blanks:${id}:${help}`);
    ctx.used.add(qid);
    ctx.used.add(`blanks.${id}`);
    return {
      id: qid, kind: 'blanks', form: 'blanks', tier: TIER[help], verses: [one(id)],
      tokens: out, blanks, help, ...(bank ? { bank } : {}),
      ...(help === 'letters' || help === 'none' || help === 'verse' ? { harder: true } : {}),
    };
  }
  return null;
}

/**
 * The same verse with other words hidden (the step engine's return after a miss). Words hidden before are
 * avoided while enough others exist. `verse` help hides everything already: null. Synchronous: the verse is
 * rebuilt from the question's own tokens.
 */
export function regenerateBlanks(q: BlanksPlay, attempt: number, rng: Rng, lx: { isContent(w: string): boolean } = new Lexicon()): BlanksPlay | null {
  if (q.help === 'verse') return null;
  // Tap and more come back with the same gaps: the person missed a letter, not the words.
  if (q.help === 'tap' || q.help === 'more') return null;
  if (q.maker === 'blanks') return regenerateMade(q, rng, lx);
  const full: Token[] = [];
  const hiddenBefore = new Set<string>();
  let text = '';
  for (const t of q.tokens) text += 'blank' in t ? q.blanks[t.blank] ?? '' : t.text;
  const re = tokens(text);
  if (re.length !== q.tokens.length) return null;
  re.forEach((t, i) => {
    full.push(t);
    const orig = q.tokens[i]!;
    if ('blank' in orig && t.word) hiddenBefore.add(wordKey(t.word));
  });
  const blankable = full.filter((t) => t.word).length;
  const n = q.help === 'bank' ? Math.max(3, Math.min(5, q.blanks.length)) : q.blanks.length;
  void attempt;
  const hidden = pickHidden(full, Math.min(n, blankable - 1), rng, hiddenBefore);
  if (hidden.length === 0) return null;
  const { tokens: out, blanks } = assemble(full, hidden);
  let bank: string[] | undefined;
  if (q.help === 'bank') {
    const taken = new Set(blanks.map(wordKey));
    const extras = shuffled(full.filter((t) => t.word && t.word.length >= 4 && !taken.has(wordKey(t.word))).map((t) => t.word!), rng)
      .filter((w, i, a) => a.findIndex((x) => wordKey(x) === wordKey(w)) === i).slice(0, BANK_EXTRAS);
    bank = shuffled([...blanks, ...extras], rng);
  }
  const { bank: _b, ...rest } = q;
  void _b;
  return { ...rest, tokens: out, blanks, ...(bank ? { bank } : {}) };
}

// ---------------------------------------------------------------------------------------------------------------
// The app-made content model (design-content.md section 2): synchronous, over the verses a `Maker` has loaded.

/** `tokens()` keeps a closing quote that follows punctuation in the word ("garden?’"): split it off. */
function cleanTokens(list: Token[]): Token[] {
  const out: Token[] = [];
  for (const t of list) {
    // Words joined by a dash ("morning\u2014the") are two words; a name joined by a dash (Beth\u2013Eden) stays one.
    if (t.word && /[\u2014\u2013]/.test(t.word)) {
      const parts = t.word.split(/([\u2014\u2013]+)/).filter(Boolean);
      const caps = parts.filter((p) => !/^[\u2014\u2013]+$/.test(p));
      if (caps.length > 1 && caps.every((p) => /^\p{Lu}/u.test(p))) { out.push({ text: t.word }); continue; }
      for (const part of parts) {
        out.push(/^[\u2014\u2013]+$/.test(part) || [...part].length < 3 ? { text: part } : { text: part, word: part });
      }
      continue;
    }
    const m = t.word ? /^(.*?[\p{L}\p{N}])([.,;:!?)\u201d]+[\u2019']+)$/u.exec(t.word) : null;
    if (m) { out.push({ text: m[1]!, word: m[1]! }, { text: m[2]! }); continue; }
    // A closing single quote ("flesh\u2019") or an opening one is not part of the word (an apostrophe after s is: sons\u2019).
    const q = t.word ? /^(.*[\p{L}\p{N}])([\u2019']+)$/u.exec(t.word) : null;
    if (q && !/s$/i.test(q[1]!)) { out.push({ text: q[1]!, word: q[1]! }, { text: q[2]! }); continue; }
    const lead = t.word ? /^([\u2018\u201c"']+)([\p{L}\p{N}].*)$/u.exec(t.word) : null;
    if (lead) { out.push({ text: lead[1]! }, { text: lead[2]!, word: lead[2]! }); continue; }
    out.push(t);
  }
  return out;
}

/** The same word, ignoring case, accents and apostrophes (sons / sons’). */
const sameWord = (a: string, b: string): boolean => words(a).join('') === words(b).join('');

const DIVINE_WORD = /^(LORD|GOD|JEHOVAH|YAHWEH)$/;
/** Groups of words that answer each other: a gap on one is guessed from the other. */
const SYNONYMS: string[][] = [
  ['pure', 'lovely', 'honest', 'just', 'true', 'noble', 'right', 'holy'], ['poor', 'needy', 'afflicted', 'destitute'],
  ['descendants', 'offspring', 'seed', 'children', 'posterity', 'sons'], ['vanity', 'vapor', 'breath', 'futility', 'meaningless'],
  ['wicked', 'evil', 'sinners', 'ungodly', 'corrupt', 'wickedness', 'sinful'], ['strength', 'might', 'power'], ['wisdom', 'understanding', 'knowledge', 'discretion'],
  ['sorrow', 'grief', 'mourning', 'sadness'], ['hate', 'despise', 'abhor', 'loathe'], ['fear', 'dread', 'terror', 'afraid'],
  ['people', 'peoples', 'nation', 'nations', 'folk', 'gentiles', 'heathen', 'tribes'], ['city', 'town', 'village'], ['mountain', 'hill', 'mount'], ['sword', 'spear', 'bow', 'arrow'],
  ['house', 'palace', 'temple', 'court', 'chapel'], ['king', 'ruler', 'prince', 'lord'], ['gold', 'silver', 'brass', 'iron'],
  ['summer', 'winter', 'harvest', 'cold', 'heat', 'seedtime', 'spring'], ['behind', 'ahead', 'before', 'after'], ['plant', 'pluck', 'build', 'break'], ['cry', 'weep', 'mourn'],
  ['earth', 'ground', 'world', 'land', 'soil', 'homeland', 'country'],
  ['commandments', 'commandment', 'commands', 'command', 'statutes', 'statute', 'laws', 'law', 'ordinances', 'precepts', 'decrees', 'testimonies'],
  ['blessed', 'sanctified', 'hallowed', 'consecrated'],
  ['created', 'create', 'made', 'make', 'formed', 'form', 'fashioned', 'fashion'],
  ['judgment', 'justice', 'righteousness', 'equity', 'uprightness'],
  ['forgive', 'pardon', 'spare', 'spared', 'remit'], ['preserved', 'preserve', 'saved', 'save', 'spared', 'spare', 'rescued', 'rescue', 'delivered', 'deliver', 'redeemed'],
  ['yield', 'yielding', 'bear', 'bearing', 'bringing', 'produce'],
  ['lived', 'live', 'resided', 'reside', 'dwell', 'dwelt', 'dwelling', 'inhabit', 'abode', 'sojourn'],
  ['kindness', 'favor', 'favour', 'grace', 'mercy', 'lovingkindness', 'goodness'],
  ['anger', 'wrath', 'fury', 'rage', 'indignation'], ['lips', 'lip', 'mouth', 'tongue', 'tongues', 'knee', 'knees'],
  ['happen', 'happeneth', 'befall', 'occur', 'come', 'cometh', 'came', 'approach', 'goeth', 'went', 'turneth', 'returneth', 'return'],
  ['take', 'took', 'taken', 'carry', 'carried', 'carrieth', 'report', 'brought'],
  ['know', 'knew', 'known', 'perceive', 'perceived', 'see', 'saw', 'seen', 'learn', 'learned', 'hear', 'heard', 'hearken', 'heed', 'listen', 'listened', 'receive', 'received', 'understood'],
  ['dull', 'blunt', 'unsharpened'], ['thought', 'meant', 'intended', 'purposed', 'devised', 'planned', 'imagined'],
  ['songs', 'song', 'melody', 'music', 'psalm', 'hymns'], ['acquired', 'owned', 'possessed', 'gotten', 'gained', 'purchased'],
  ['devoured', 'devour', 'consume', 'consumed', 'eaten', 'swallow'], ['petition', 'request', 'requests', 'supplication', 'prayer', 'prayers', 'entreaty'],
  ['east', 'west', 'north', 'south'], ['profit', 'gain', 'advantage', 'excellency', 'increase', 'benefit'],
  ['wealth', 'riches', 'treasure', 'substance', 'possessions', 'goods'], ['needs', 'interests', 'affairs'], ['bread', 'food', 'meat', 'provision', 'provisions', 'victuals'],
  ['stayed', 'stay', 'restrained', 'restrain', 'stopped', 'stop', 'withheld', 'withhold'], ['moved', 'journeyed', 'traveled', 'departed', 'removed'],
  ['labor', 'labored', 'labour', 'laboured', 'toil', 'toiled', 'wrought', 'worked', 'work', 'works', 'deeds', 'device'],
  ['garden', 'gardens', 'paradise'], ['kindred', 'kin', 'family', 'relatives', 'nativity', 'birthplace'],
  ['gift', 'gifts', 'offering', 'offerings', 'sacrifice', 'sacrifices', 'tithes', 'tithe', 'support'],
  ['sickly', 'thin', 'lean', 'gaunt', 'feeble'], ['cedars', 'cedar', 'oaks', 'oak', 'trees', 'tree', 'olive', 'olives'], ['day', 'days', 'daytime', 'daylight'],
  ['persecuted', 'persecute', 'destroy', 'destroyed', 'destroyeth', 'oppress', 'oppressed', 'oppression'],
  ['cattle', 'livestock', 'beasts', 'beast', 'creeping', 'fowl'],
  ['truth', 'word', 'words', 'saying', 'sayings'], ['womb', 'bowels', 'belly'], ['voice', 'matter', 'report', 'tidings', 'news'],
];
/** A word may stand in more than one group (spare: forgive and save). */
const GROUP_OF = new Map<string, number[]>();
SYNONYMS.forEach((g, i) => g.forEach((w) => GROUP_OF.set(w, [...(GROUP_OF.get(w) ?? []), i])));
const base = (w: string): string => words(w).join('');
/** Two words that mean the same or the same kind of thing: one stem (vanity/vanities) or one synonym group. */
export function related(a: string, b: string): boolean {
  const x = base(a), y = base(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const n = Math.min(x.length, y.length);
  let k = 0;
  while (k < n && x[k] === y[k]) k++;
  if (k >= 5 || (k >= 4 && n <= 5)) return true;
  const gx = GROUP_OF.get(x), gy = GROUP_OF.get(y);
  return !!gx && !!gy && gx.some((g) => gy.includes(g));
}

/** A word that holds the other (floodwaters/water, homeland/land, Gentiles/nations by group): too close to be a distractor. */
export function overlaps(a: string, b: string): boolean {
  const x = base(a), y = base(b);
  if (!x || !y) return false;
  if (related(a, b)) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 4 && long.includes(short);
}

/** The words of a text, folded and in order (for phrases attested in the passage). */
const wordList = (t: string): string[] => words(t);

/**
 * Phrases the loaded verses show: pairs and triples of neighbouring words. A bank extra that makes a phrase with the words
 * around a gap ("O Lord Jehovah, cease, I beseech thee"; "keep my covenant") is a second answer, so it is not offered.
 */
export class Phrases {
  readonly two = new Set<string>();
  readonly three = new Set<string>();
  constructor(texts: Iterable<string>) {
    for (const t of texts) {
      const w = wordList(t);
      for (let i = 0; i + 1 < w.length; i++) {
        this.two.add(`${w[i]} ${w[i + 1]}`);
        if (i + 2 < w.length) this.three.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
      }
    }
  }
  /** `cand` fits between `before` and `after` (the words around the gap) by what the passage shows. */
  fits(before: readonly string[], cand: string, after: readonly string[]): boolean {
    const c = words(cand).join(' ');
    if (!c || c.includes(' ')) return false;
    const [b1, b2] = [before[before.length - 2], before[before.length - 1]];
    const [a1, a2] = [after[0], after[1]];
    const lb = b2 !== undefined && this.two.has(`${b2} ${c}`);
    const la = a1 !== undefined && this.two.has(`${c} ${a1}`);
    const tb = b1 !== undefined && b2 !== undefined && this.three.has(`${b1} ${b2} ${c}`);
    const ta = a1 !== undefined && a2 !== undefined && this.three.has(`${c} ${a1} ${a2}`);
    // Both neighbours attested, and one of them a content word ("every knee" / "knee should": every tongue should confess).
    return (lb && la && (tb || ta || !FUNCTION_WORDS.has(b2!) || !FUNCTION_WORDS.has(a1!))) || (ta && !FUNCTION_WORDS.has(a2!)) || (tb && !FUNCTION_WORDS.has(b1!));
  }
}
const phrasesOf = new WeakMap<object, { n: number; p: Phrases }>();

/** Words that may stand in a list item beside the item itself ("and your vineyards"). */
const LIST_DET = new Set(['the', 'a', 'an', 'your', 'his', 'her', 'thy', 'thine', 'my', 'mine', 'their', 'our', 'its', 'all', 'every']);
const POSSESSIVE = new Set(['his', 'her', 'thy', 'thine', 'your', 'my', 'their', 'our']);

/** Hidden words are at least this many words apart (design-content.md: "at least 4 words apart"). */
export const MIN_BLANK_DISTANCE = 4;

const styleAtOffset = (rich: ReturnType<typeof richOf>, pos: number) => {
  let at = 0;
  for (const run of rich) { if (pos < at + run.t.length) return run.s; at += run.t.length; }
  return undefined;
};

/**
 * The words to hide in one verse for the made blanks: content words only, never the divine name (nor a word standing beside it),
 * never a word whose form stands elsewhere in the verse, never a sentence-opening capital; one from each part of the verse, at least
 * `MIN_BLANK_DISTANCE` words apart, no pair that answers each other. Null when too few fit. Words in `avoid` (folded) are used only
 * when nothing else fits. `n` fixes the number of gaps (default by verse length).
 */
function pickMadeHidden(
  toks: Token[], text: string, rich: ReturnType<typeof richOf>, lx: { isContent(w: string): boolean }, rng: Rng, help: BlankHelp, count: number,
  o: { n?: number; avoid?: ReadonlySet<string> } = {},
): { hidden: number[]; offs: number[]; all: number[] } | null {
  let off = 0;
  const offs = toks.map((t) => { const o = off; off += t.text.length; return o; });
  let ord = 0;
  const ordinal = toks.map((t) => (t.word ? ord++ : -1));
  const rawRich = (i: number) => styleAtOffset(rich, offs[i]!);
  const wordIdx = toks.map((t, i) => (t.word ? i : -1)).filter((i) => i >= 0);
  const divineAt = (i: number): boolean => rawRich(i) === 'divine_name' || DIVINE_WORD.test(toks[i]!.word!);
  const fair = (i: number): boolean => {
    const w = toks[i]!.word!;
    if (divineAt(i) || /^(jehovah|yahweh|god|lord)$/i.test(w)) return false;
    const k = wordIdx.indexOf(i);
    if (wordIdx.some((j) => j !== i && sameWord(toks[j]!.word!, w))) return false;
    if (/^\p{Lu}/u.test(w) && (k === 0 || /(^|[.!?:])["\u201c\u2018'\s]*$/.test(text.slice(0, offs[i]!)))) return false;
    return true;
  };
  const all = toks.map((t, i) => (t.word && (help === 'verse' || (lx.isContent(t.word) && fair(i))) ? i : -1)).filter((i) => i >= 0);
  const frame = (i: number): string => words(text.slice(0, offs[i]!)).slice(-2).join(' ');
  const after = (i: number): string => words(text.slice(offs[i]! + toks[i]!.text.length)).slice(0, 2).join(' ');
  const joined = (a: number, b: number): boolean => {
    const [x, y] = a < b ? [a, b] : [b, a];
    const gap = ordinal[y]! - ordinal[x]!;
    const between = words(text.slice(offs[x]! + toks[x]!.text.length, offs[y]!));
    if (gap <= 7 && between.some((w) => w === 'and' || w === 'nor' || w === 'or')) return true;
    const raw = text.slice(offs[x]! + toks[x]!.text.length, offs[y]!);
    if (gap <= 5 && /,/.test(raw)) return true;
    // One list, however long: only links (and, nor, or, commas) and items of one or two words between the two
    // ("seedtime and harvest, and cold and heat, ... and day and night"; "gardens and your vineyards and your fig-trees and your olive-trees").
    const segs = raw.split(/,|\b(?:and|nor|or)\b/i);
    return segs.length >= 3 && !/[;:.!?]/.test(raw) && segs.every((g) => words(g).filter((w) => !LIST_DET.has(w)).length <= 2);
  };
  const prev = (i: number): string => words(text.slice(0, offs[i]!)).slice(-1)[0] ?? '';
  const name = (i: number): boolean => /^\p{Lu}/u.test(toks[i]!.word!);
  const paired = (a: number, b: number): boolean => related(toks[a]!.word!, toks[b]!.word!)
    || (frame(a) !== '' && frame(a) === frame(b)) || (after(a) !== '' && after(a) === after(b)) || joined(a, b)
    // "the fellowship of his [sufferings] ... unto his [death]": two gaps after the same possessive swap.
    || (POSSESSIVE.has(prev(a)) && prev(a) === prev(b))
    // Two names in one verse often swap (Israel / Isaac as the nation): at most one name is hidden.
    || (name(a) && name(b));
  if (help === 'verse') return all.length < 3 ? null : { hidden: all, offs, all };
  const avoidKeys = o.avoid ?? new Set<string>();
  for (const useAvoid of avoidKeys.size ? [true, false] : [false]) {
    const cand = useAvoid ? all.filter((i) => !avoidKeys.has(base(toks[i]!.word!))) : all;
    const n = Math.min(o.n ?? (count > 24 ? 4 : 3), Math.floor(cand.length / 2));
    if (n < 2) continue;
    // Long words weigh more; one from each part of the verse, far apart, no word twice.
    const hidden: number[] = [];
    for (let k = 0; k < n; k++) {
      const part = cand.slice(Math.floor((k * cand.length) / n), Math.floor(((k + 1) * cand.length) / n))
        .filter((i) => !hidden.some((p) => Math.abs(ordinal[p]! - ordinal[i]!) < MIN_BLANK_DISTANCE || sameWord(toks[p]!.word!, toks[i]!.word!) || paired(p, i)));
      if (part.length) {
        const sorted = shuffled(part, rng).sort((a, b) => Math.min(8, toks[b]!.word!.length) - Math.min(8, toks[a]!.word!.length));
        hidden.push(sorted[Math.floor(rng() * Math.min(2, part.length))]!);
      }
    }
    if (hidden.length < 2) continue;
    return { hidden: hidden.sort((a, b) => a - b), offs, all };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// The made blanks: `tap` and `more` hide words from the marks of the official version; first letters are the buttons.

const HELP_CODE: Partial<Record<BlankHelp, number>> = { tap: 1, more: 2, none: 3, verse: 4 };

/** A word of a verse, split at whitespace, with the punctuation around it. */
export interface RawWord { at: number; start: number; end: number; pre: string; core: string; post: string }

/** The words of a verse as the marks count them: split at whitespace; `core` is the word without punctuation around it. */
export function rawWords(text: string): RawWord[] {
  const out: RawWord[] = [];
  let at = 0;
  for (const m of text.matchAll(/\S+/g)) {
    const raw = m[0];
    const pre = /^[^\p{L}\p{N}]*/u.exec(raw)![0];
    const rest = raw.slice(pre.length);
    let post = /[^\p{L}\p{N}]*$/u.exec(rest)![0];
    let core = rest.slice(0, rest.length - post.length);
    // A plural possessive keeps its apostrophe (sons').
    if (core && /s$/i.test(core) && /^['\u2019]/.test(post) && post.length === 1) { core += post; post = ''; }
    out.push({ at: at++, start: m.index!, end: m.index! + raw.length, pre: core ? pre : raw, core, post: core ? post : '' });
  }
  return out;
}

const sentenceStart = (ws: readonly RawWord[], i: number): boolean => {
  if (i === 0) return true;
  const prev = ws[i - 1]!;
  return /[.!?:][\u201d\u2019"')\]]*$/.test(prev.pre + prev.core + prev.post);
};
/** A capital that is not only due to a sentence start: a name. */
const properAt = (ws: readonly RawWord[], i: number): boolean => /^\p{Lu}/u.test(ws[i]!.core) && !sentenceStart(ws, i);
/** The first letter for comparing: without case and accents, a composed syllable kept whole. */
const firstKey = (w: string): string => Array.from(fold(Array.from(w)[0] ?? '').normalize('NFC'))[0] ?? '';
/** A gap without its button could never be filled: such a question is not asked. */
const withLetters = (q: BlanksPlay, letters: string[]): BlanksPlay | null => (q.blanks.every((b) => letters.some((l) => firstKey(l) === firstKey(b.replace(/^[^\p{L}\p{N}]+/u, '')))) ? { ...q, letters } : null);

/** Without the apostrophe of a plural possessive (sons\u2019), which the marks leave outside the word. */
const unended = (w: string): string => fold(w).replace(/'+$/, '');

/** The marks that stand: the word at `at` in this text is the marked word. Others are ignored. */
export function validMarks(ws: readonly RawWord[], marks: readonly BlankMark[] | undefined): BlankMark[] {
  const seen = new Set<number>();
  const out: BlankMark[] = [];
  for (const k of marks ?? []) {
    const w = ws[k.at];
    if (!w || !w.core || seen.has(k.at) || unended(w.core) !== unended(k.word)) continue;
    seen.add(k.at);
    out.push(k);
  }
  return out;
}

/** How many gaps a help wants (`lo` at least), decided by the seeded rng. */
function wanted(help: BlankHelp, n: number, rng: Rng): { lo: number; t: number } {
  const lo = n < 10 ? 2 : 3;
  if (help === 'more') return { lo, t: Math.min(5 + Math.floor(rng() * 4), Math.max(lo, Math.floor(n / 2))) };
  if (n < 10) return { lo, t: 2 + Math.floor(rng() * 2) };
  return { lo, t: 3 + Math.floor(rng() * 3) };
}

/**
 * The gaps of variant `variant` of a verse: heavier marks first, spread over the verse, never three side by side, a word
 * that stands twice last (weight 3: both are hidden). Variant k avoids the words of the variants before it. Fixed by the
 * verse, the help and the variant, so the same id is the same question. Null when too few marks stand.
 */
export function chooseGaps(verseId: number, ws: readonly RawWord[], marks: readonly BlankMark[], help: BlankHelp, variant: number): number[] | null {
  const n = ws.length;
  if (marks.length === 0) return null;
  // The same word, or its stem ("threshed" beside "threshing"): one standing open tells the other.
  const stem = (w: string) => { const f = fold(w).replace(/['\u2019].*$/, ''); return f.length > 5 ? f.slice(0, 5) : f; };
  const occ = new Map<string, number[]>();
  ws.forEach((w, i) => { if (w.core) occ.set(stem(w.core), [...(occ.get(stem(w.core)) ?? []), i]); });
  const altsAt = new Map(marks.map((mk) => [mk.at, mk.alts ?? '']));
  const letterAt = (i: number) => firstKey(ws[i]!.core);
  // The letter of one gap must not be that of another version's word at the other gap.
  const clash = (a: number, b: number) => letterAt(a) !== letterAt(b) && ((altsAt.get(a) ?? '').includes(letterAt(b)) || (altsAt.get(b) ?? '').includes(letterAt(a)));
  const earlier: number[][] = [];
  let avoid = new Set<number>();
  let result: number[] | null = null;
  const run3 = (set: Set<number>): boolean => { for (const x of set) if (set.has(x + 1) && set.has(x + 2)) return true; return false; };
  for (let k = 1; k <= variant; k++) {
    const rng = mulberry32(seedFrom(verseId, HELP_CODE[help] ?? 9, k));
    const { lo, t } = wanted(help, n, rng);
    const cands = marks.map((mk) => ({ i: mk.at, w: mk.weight, others: (occ.get(stem(ws[mk.at]!.core)) ?? []).filter((x) => x !== mk.at), r: rng() }));
    // A word that stands three times or more would fill the question with one letter: only a pair is hidden together.
    const both = (c: (typeof cands)[number]) => c.w === 3 && c.others.length < 2;
    const hidden = new Set<number>();
    for (let guard = 0; hidden.size < t && guard < 40; guard++) {
      let best: { c: (typeof cands)[number]; score: number } | null = null;
      for (const c of cands) {
        if (hidden.has(c.i)) continue;
        const group = both(c) ? [c.i, ...c.others] : [c.i];
        if (run3(new Set([...hidden, ...group]))) continue;
        if (group.some((x) => [...hidden].some((h) => clash(x, h)))) continue;
        // A word that stands open elsewhere only when there is nothing else to ask.
        if (c.others.length && !both(c) && hidden.size >= lo) continue;
        let dist = n;
        for (const h of hidden) dist = Math.min(dist, Math.abs(h - c.i));
        const spread = hidden.size ? (Math.min(dist, 8) / 8) * 8 : 0;
        const score = c.w * 10 + c.r * 4 + spread - (c.others.length && !both(c) ? 60 : 0) - (avoid.has(c.i) ? 12 : 0);
        if (!best || score > best.score) best = { c, score };
      }
      if (!best) break;
      for (const x of (both(best.c) ? [best.c.i, ...best.c.others] : [best.c.i])) hidden.add(x);
    }
    if (hidden.size < lo) return null;
    result = [...hidden].sort((a, b) => a - b);
    // Mostly the same gaps as an earlier variant is the same question again.
    const same = result;
    if (earlier.some((e) => same.filter((x) => e.includes(x)).length * 2 > Math.min(e.length, same.length) + 1)) return null;
    earlier.push(same);
    avoid = new Set([...avoid, ...result]);
  }
  return result;
}

/** First letters of another name of the same person: never offered beside this one. */
const ANOTHER_NAME: Readonly<Record<string, string>> = { christ: 'jl', jesus: 'cl', jacob: 'i', israel: 'j', peter: 'sc', simon: 'pc', cephas: 'ps', paul: 's', saul: 'p' };

/** The buttons: one per distinct first letter of the gaps (a capital when a gap word is a name), plus 1-2 letters that fit no gap (up to 3 when that leaves fewer than four buttons). */
export function lettersFor(ws: readonly RawWord[], gaps: readonly number[], near: ReadonlyArray<readonly RawWord[]>, isContent: (w: string) => boolean, rng: Rng, names?: ReadonlySet<string>, alts = ''): string[] {
  const own = new Map<string, string>();
  for (const i of gaps) {
    const key = firstKey(ws[i]!.core);
    const ch = Array.from(ws[i]!.core)[0]!;
    const proper = properAt(ws, i) || (/^\p{Lu}/u.test(ws[i]!.core) && !!names?.has(fold(ws[i]!.core)));
    if (!own.has(key) || proper) own.set(key, proper ? ch.toUpperCase() : ch.toLowerCase());
  }
  // A letter that would also fit a gap: another word of a synonym group of a gap word, or the other divine name.
  const banned = new Set([...own.keys(), ...alts]);
  for (const i of gaps) {
    const b = base(ws[i]!.core);
    for (const g of GROUP_OF.get(b) ?? []) for (const w of SYNONYMS[g]!) banned.add(firstKey(w));
    if (b === 'god') banned.add('l');
    if (b === 'lord' || b === 'jehovah') banned.add('g');
    for (const c of ANOTHER_NAME[b] ?? '') banned.add(c);
  }
  const pool: Array<{ key: string; ch: string }> = [];
  for (const v of near) {
    v.forEach((w, i) => {
      if (!w.core || /[^\p{L}'\u2019]/u.test(w.core) || Array.from(w.core).length < 3 || !isContent(w.core)) return;
      const key = firstKey(w.core);
      if (!key || banned.has(key)) return;
      const ch = Array.from(w.core)[0]!;
      pool.push({ key, ch: properAt(v, i) ? ch.toUpperCase() : ch.toLowerCase() });
    });
  }
  const out = [...own.values()];
  // Few letters of its own ("Vanity of vanities"): more extras, so a tap is still a choice.
  const extra = Math.max(1 + Math.floor(rng() * 2), Math.min(3, 4 - own.size));
  const taken = new Set<string>();
  for (const c of shuffled(pool, rng)) {
    if (taken.size >= extra) break;
    if (taken.has(c.key)) continue;
    taken.add(c.key);
    out.push(c.ch);
  }
  // Nothing nearby is safe: a common letter that no gap could take.
  if (taken.size === 0 && [...own.keys()].every((k) => /^[a-z]$/.test(k))) {
    const spare = shuffled([...'bcdfghlmnprstw'], rng).find((c) => !banned.has(c));
    if (spare) out.push(spare);
  }
  return shuffled(out, rng);
}

const endsSentence = (t: string): boolean => /[.?!:][\u201d\u2019"')\]]*\s*$/.test(t);

/** Tokens of a verse with the words `gaps` (indexes of its whitespace words) hidden, and the answers in order. */
function tokensWithGaps(v: Verse, ws: readonly RawWord[], gaps: ReadonlySet<number>): { tokens: BlankToken[]; answers: string[] } {
  const rich = richOf(v);
  const out: BlankToken[] = [];
  const answers: string[] = [];
  let at = 0;
  for (const w of ws) {
    if (w.start > at) out.push({ text: v.text.slice(at, w.start) });
    if (w.pre) out.push({ text: w.pre });
    if (w.core) {
      if (gaps.has(w.at)) out.push({ blank: answers.push(w.core) - 1 });
      else { const st = styleAtOffset(rich, w.start + w.pre.length); out.push({ text: w.core, ...(st ? { style: st } : {}) }); }
    }
    if (w.post) out.push({ text: w.post });
    at = w.end;
  }
  if (at < v.text.length) out.push({ text: v.text.slice(at) });
  return { tokens: out, answers };
}

/** The neighbouring verse shown for context: the verse is short or starts mid-sentence, and the neighbour shows no hidden word. */
function contextOf(m: Maker, src: Source, hiddenWords: readonly string[]): { before?: ShownVerse; after?: ShownVerse } {
  const store = src.official ? m.fillStore : m.store;
  const prev = store.get(src.verse.id - 1), next = store.get(src.verse.id + 1);
  if (countWords(src.verse.text) >= 9 && (!prev || endsSentence(prev.text))) return {};
  const hidden = new Set(hiddenWords.map((w) => words(w).join('')));
  // Not a verse this step asks about: the context would give its answer.
  const clean = (v: Verse | undefined) => (v && !(m.stepShown.get(v.id) ?? 0) && !words(v.text).some((w) => hidden.has(w)) ? v : undefined);
  const shown = (v: Verse): ShownVerse => ({ id: v.id, text: v.text, rich: richOf(v) });
  const b = clean(prev);
  if (b) return { before: shown(b) };
  const a = clean(next);
  return a ? { after: shown(a) } : {};
}

/** Words of the verses around `src`, for the extra letters. */
function nearWords(m: Maker, src: Source): RawWord[][] {
  const all = (src.official ? m.fillStore : m.store).all();
  const at = all.findIndex((x) => x.id === src.verse.id);
  const glued = src.official ? m.gluedFill : m.glued;
  return all.filter((x, k) => x.id !== src.verse.id && Math.abs(k - at) <= 12 && !glued.has(x.id)).map((x) => rawWords(x.text));
}

/** `blanks.<verse>.<help>.<n>` for tap and more; `blanks.<verse>.none` and `.verse` for the typed forms. */
export const blanksIdOf = (verse: number, help: BlankHelp, variant: number): string => (help === 'tap' || help === 'more' ? `blanks.${verse}.${help}.${variant}` : `blanks.${verse}.${help}`);
const usedKey = (help: BlankHelp, verse: number, variant: number): string => (help === 'tap' || help === 'more' ? `blanks-${help}:${verse}:${variant}` : `blanks-${help}:${verse}`);

/** The word bank of the unspaced scripts: the hidden words plus two from nearby verses that answer no gap. */
function bankFor(m: Maker, v: Verse, toks: Token[], answers: string[], all: number[], offs: number[], rng: Rng): string[] {
  const own = new Set(words(v.text));
  const at = m.index(v.id);
  const near = m.verses.filter((x) => x.id !== v.id && Math.abs(m.verses.indexOf(x) - at) < 25);
  const every = m.store.all();
  let cached = phrasesOf.get(m.store);
  if (!cached || cached.n !== every.length) phrasesOf.set(m.store, (cached = { n: every.length, p: new Phrases(every.map((x) => x.text)) }));
  const phrases = cached.p;
  const fairWords = all.map((i) => toks[i]!.word!);
  const around = all.map((i) => ({ before: words(v.text.slice(0, offs[i]!)), after: words(v.text.slice(offs[i]! + toks[i]!.text.length)) }));
  const bad = (w: string): boolean => fairWords.some((a) => sameWord(a, w) || overlaps(a, w)) || around.some((g) => phrases.fits(g.before, w, g.after));
  const extra: string[] = [];
  for (const x of shuffled(near.length ? near : m.verses.filter((y) => y.id !== v.id), rng)) {
    if (extra.length === 2) break;
    if (m.glued.has(x.id)) continue;
    for (const w of shuffled(cleanTokens(tokens(x.text)).map((t) => t.word).filter((t): t is string => !!t && m.lx.isContent(t) && t.length > 3 && /^\p{Ll}/u.test(t) && !own.has(words(t)[0] ?? '')), rng)) {
      if (extra.includes(w) || bad(w) || extra.some((e) => overlaps(e, w)) || DIVINE_WORD.test(w) || /^(god|lord|jehovah)$/i.test(w)) continue;
      extra.push(w);
      break;
    }
  }
  return shuffled([...answers, ...extra], rng);
}

/** One `blanks` question on a verse: gaps from the official version's marks, else words picked from the open version. */
function buildBlanks(m: Maker, id: number, help: BlankHelp, variant: number): BlanksPlay | null {
  const ask = m.prompt('blanks');
  const src = m.source(id);
  if (!ask || !src || !m.pickableIn(src)) return null;
  const v = src.verse;
  const text = v.text.replace(/\s+/g, ' ').trim();
  const spaced = /\s/.test(text);
  const rich = richOf(v);
  const head = { id: blanksIdOf(id, help, variant), kind: 'blanks' as const, form: 'blanks' as const, maker: 'blanks', prompt: 'blanks', ask, verses: [one(id)], ref: m.refOf(id, src.label) };
  const rng = mulberry32(seedFrom(id, HELP_CODE[help] ?? 9, variant, 77));
  const harder = help !== 'tap' || m.harder ? { harder: true as const } : {};
  const pickedTokens = (toks: Token[], hidden: readonly number[], offs: readonly number[]): { tokens: BlankToken[]; answers: string[] } => {
    const set = new Set(hidden);
    const answers: string[] = [];
    const out: BlankToken[] = toks.map((t, i) => (set.has(i) ? { blank: answers.push(t.word!) - 1 } : { text: t.text, ...(styleAtOffset(rich, offs[i]!) ? { style: styleAtOffset(rich, offs[i]!) } : {}) }));
    return { tokens: out, answers };
  };

  if (help === 'verse') {
    if (!spaced || countWords(text) > VERSE_HELP_MAX_WORDS) return null;
    const toks = cleanTokens(everyWordTokens(v.text));
    const picked = pickMadeHidden(toks, v.text, rich, m.lx, rng, 'verse', countWords(text));
    if (!picked) return null;
    const { tokens: out, answers } = pickedTokens(toks, picked.hidden, picked.offs);
    return { ...head, tier: TIER.verse, tokens: out, blanks: answers, help, ...harder };
  }

  const ws = rawWords(v.text);
  if (src.official) {
    // A verse without marks is not asked; marks that no longer match the text are ignored.
    const marks = validMarks(ws, m.env.fill!.blanks.verses[id]);
    const gaps = chooseGaps(id, ws, marks, help, variant);
    if (!gaps) return null;
    const { tokens: out, answers } = tokensWithGaps(v, ws, new Set(gaps));
    const ctx = contextOf(m, src, answers);
    const q = { ...head, tier: TIER[help], tokens: out, blanks: answers, help, ...ctx, ...harder };
    const alts = marks.filter((k) => gaps.includes(k.at)).map((k) => k.alts ?? '').join('');
    return help === 'none' ? q : withLetters(q, lettersFor(ws, gaps, nearWords(m, src), (w) => m.lx.isContent(w), rng, m.names, alts));
  }

  // The open version: words picked by the older rules, other words in each variant.
  const toks = cleanTokens(tokens(v.text));
  const avoid = new Set<string>();
  let picked: ReturnType<typeof pickMadeHidden> = null;
  for (let k = 1; k <= variant; k++) {
    picked = pickMadeHidden(toks, v.text, rich, m.lx, mulberry32(seedFrom(id, HELP_CODE[help] ?? 9, k, 78)), help, countWords(text), { n: help === 'more' ? 6 : undefined, avoid });
    if (!picked) return null;
    for (const i of picked.hidden) avoid.add(base(toks[i]!.word!));
  }
  if (!picked) return null;
  const { tokens: out, answers } = pickedTokens(toks, picked.hidden, picked.offs);
  if (!spaced) return { ...head, tier: TIER.bank, tokens: out, blanks: answers, help: 'bank', bank: bankFor(m, v, toks, answers, picked.all, picked.offs, rng), ...harder };
  const ctx = contextOf(m, src, answers);
  const q = { ...head, tier: TIER[help], tokens: out, blanks: answers, help, ...ctx, ...harder };
  if (help === 'none') return q;
  // The words as they were hidden: a word joined to another by a dash is a word of its own here.
  const own: RawWord[] = [];
  const at = new Map<number, number>();
  toks.forEach((t, i) => {
    if (t.word) { at.set(i, own.length); own.push({ at: own.length, start: picked!.offs[i]!, end: picked!.offs[i]! + t.text.length, pre: '', core: t.word, post: '' }); }
    else if (own.length) own[own.length - 1]!.post += t.text.trim();
  });
  return withLetters(q, lettersFor(own, picked.hidden.map((i) => at.get(i)!), nearWords(m, src), (w) => m.lx.isContent(w), rng, m.names));
}

/**
 * One `blanks` question: `help` is tap, more, none or verse (`bank` and `letters` of older stage data read as tap and more).
 * `variant` (1-3) picks another choice of hidden words in tap and more; without it the first not yet asked is taken.
 * The verses come from `pool` (key and connected verses are handed over) or from the range, least asked first.
 */
export function blanksQ(m: Maker, range: readonly VerseRange[] | null, helpIn: BlankHelp = 'tap', pool?: Verse[], variant?: number): BlanksPlay | null {
  const help = normHelp(helpIn);
  const multi = help === 'tap' || help === 'more';
  const free = (id: number): number[] => (multi ? [1, 2, 3].filter((n) => !m.used.has(usedKey(help, id, n))) : m.used.has(usedKey(help, id, 1)) ? [] : [1]);
  const wantVariant = variant ?? m.want?.variant;
  const candidates = (pool ?? m.in(range ?? []).filter((v) => m.inPart(v.id) && (m.shown.get(v.id) ?? 0) < m.maxShown && (m.stepShown.get(v.id) ?? 0) < 2));
  const names = (id: number): number => {
    if (!m.namesFirst) return 0;
    const marks = m.env.fill?.blanks.verses[id] ?? [];
    return marks.some((k) => k.weight === 3 && /^\p{Lu}/u.test(k.word)) ? 0 : 1;
  };
  const order = pool ? candidates : shuffled(candidates, m.rng).sort((a, b) =>
    names(a.id) - names(b.id) || m.crowd(a.id) - m.crowd(b.id) || free(b.id).length - free(a.id).length || ((m.stepShown.get(a.id) ?? 0) - (m.stepShown.get(b.id) ?? 0)) || ((m.shown.get(a.id) ?? 0) - (m.shown.get(b.id) ?? 0)));
  for (const v of order) {
    if ((m.stepContext.has(v.id) || (!pool && (m.noAsk.has(v.id) || (m.once && m.filled.includes(v.id)) || (m.noRepeat && m.repeats(v.id))))) && !m.want) continue;
    const open = free(v.id);
    for (const n of wantVariant ? [wantVariant] : open) {
      if (!multi && n !== 1) continue;
      // A variant asked for by the caller is skipped when it was made before; one named by a rebuild is made as it is.
      if (variant !== undefined && m.used.has(usedKey(help, v.id, n))) continue;
      const q = buildBlanks(m, v.id, help, n);
      if (!q) continue;
      m.used.add(usedKey(help, v.id, n));
      m.filled.push(v.id);
      for (const c of [q.before, q.after]) if (c) m.stepContext.add(c.id);
      m.shown.set(v.id, (m.shown.get(v.id) ?? 0) + 1);
      m.stepShown.set(v.id, (m.stepShown.get(v.id) ?? 0) + 1);
      return q;
    }
  }
  return null;
}

/**
 * A made blanks question asked again after a miss: the same verse and id, other words hidden, by the rules of `blanksQ`
 * (content words, never the divine name, far apart, no related pair), avoiding the words hidden before while others fit.
 * The bank keeps its extra words (they came from other verses) unless they now match an answer; the styles are kept.
 * Null: nothing else fits, so the same question is asked again.
 */
function regenerateMade(q: BlanksPlay, rng: Rng, lx: { isContent(w: string): boolean }): BlanksPlay | null {
  let text = '';
  const rich: Array<{ t: string; s?: NonNullable<Extract<BlankToken, { text: string }>['style']> }> = [];
  for (const t of q.tokens) {
    const piece = 'blank' in t ? q.blanks[t.blank] ?? '' : t.text;
    text += piece;
    rich.push('blank' in t || !t.style ? { t: piece } : { t: piece, s: t.style });
  }
  const toks = cleanTokens(tokens(text));
  const picked = pickMadeHidden(toks, text, rich as ReturnType<typeof richOf>, lx, rng, q.help, countWords(text), { n: q.blanks.length, avoid: new Set(q.blanks.map(base)) });
  if (!picked) return null;
  const set = new Set(picked.hidden);
  const answers: string[] = [];
  const out: BlankToken[] = toks.map((t, i) => {
    if (set.has(i)) return { blank: answers.push(t.word!) - 1 };
    const style = styleAtOffset(rich as ReturnType<typeof richOf>, picked.offs[i]!);
    return { text: t.text, ...(style ? { style } : {}) };
  });
  let bank: string[] | undefined;
  if (q.help === 'bank') {
    const own = new Set(words(text));
    const extras = (q.bank ?? []).filter((w) => !q.blanks.some((b) => sameWord(b, w)) && !own.has(words(w)[0] ?? '')
      && !answers.some((a) => sameWord(a, w) || overlaps(a, w)));
    bank = shuffled([...answers, ...extras], rng);
  }
  const { bank: _b, ...rest } = q;
  void _b;
  return { ...rest, tokens: out, blanks: answers, ...(bank ? { bank } : {}) };
}
