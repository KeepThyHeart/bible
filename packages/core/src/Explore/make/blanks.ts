/** Made `blanks` questions (design section 2): a verse with words hidden, helped by a bank, first letters, nothing, or the whole verse. */
import { shuffled, weightedPick } from '../../Exercises/rng';
import type { Rng } from '../../Exercises/rng';
import { normalizeWord } from '../../Exercises/words';
import { tokens, wordKey } from '../../Quiz/Practice/textSplit';
import type { Token } from '../../Quiz/Practice/textSplit';
import type { BlanksPlay, BlankToken } from '../play';
import { rangesContain } from '../ranges';
import { Lexicon, words } from './lex';
import type { BlankHelp, VerseId, VerseRange } from '../types';
import type { Maker } from './maker';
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

const TIER: Record<BlankHelp, number> = { bank: 1, letters: 2, none: 3, verse: 3 };

/** The id of a blanks question: `blanks.<verseId>`; with the help appended when that id is already taken in this run. */
export function blanksId(ctx: Pick<MakeContext, 'used'>, verseId: VerseId, help: BlankHelp): string {
  const plain = `blanks.${verseId}`;
  return ctx.used.has(plain) ? `${plain}.${help}` : plain;
}

export async function makeBlanks(ctx: MakeContext, spec: MakeSpec): Promise<BlanksPlay | null> {
  const help: BlankHelp = spec.help ?? 'bank';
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

/**
 * One `blanks` question on a verse: 2-4 content words hidden, one from each part of the verse, far apart, none twice.
 * Two extra words in the bank come from nearby verses, never from the verse itself. Each verse once per help.
 * `verse` help hides every word (25 words or fewer). The id is `blanks.<verse>.<help>`.
 */
export function blanksQ(m: Maker, range: readonly VerseRange[] | null, help: BlankHelp = 'bank', pool: Verse[] = m.pool(range ?? [], `blanks-${help}`, help === 'verse' ? 5 : 8)): BlanksPlay | null {
  const ask = m.prompt('blanks');
  if (!ask) return null;
  for (const v of pool) {
    // Key and connected verses are handed over directly: the section's noBlank still holds for them.
    if (m.used.has(`blanks-${help}:${v.id}`) || !m.pickable(v.id)) continue;
    const count = m.countWords(v.text);
    if (help === 'verse' && count > VERSE_HELP_MAX_WORDS) continue;
    const toks = cleanTokens(help === 'verse' ? everyWordTokens(v.text) : tokens(v.text));
    const rich = richOf(v);
    const picked = pickMadeHidden(toks, v.text, rich, m.lx, m.rng, help, count);
    if (!picked) continue;
    const { hidden, offs } = picked;
    const set = new Set(hidden);
    const answers: string[] = [];
    const out: BlankToken[] = toks.map((t, i) => (set.has(i) ? { blank: answers.push(t.word!) - 1 } : { text: t.text, ...(styleAtOffset(rich, offs[i]!) ? { style: styleAtOffset(rich, offs[i]!) } : {}) }));
    let bank: string[] | undefined;
    if (help === 'bank') {
      const own = new Set(words(v.text));
      const at = m.index(v.id);
      const near = m.verses.filter((x) => x.id !== v.id && Math.abs(m.verses.indexOf(x) - at) < 25);
      const all = m.store.all();
      let cached = phrasesOf.get(m.store);
      if (!cached || cached.n !== all.length) phrasesOf.set(m.store, (cached = { n: all.length, p: new Phrases(all.map((x) => x.text)) }));
      const phrases = cached.p;
      // Every word that may be hidden, now or when the question is asked again after a miss (the bank keeps its
      // extras then): an extra must not answer any of them, nor fit around any of them.
      const fairWords = picked.all.map((i) => toks[i]!.word!);
      const around = picked.all.map((i) => ({ before: words(v.text.slice(0, offs[i]!)), after: words(v.text.slice(offs[i]! + toks[i]!.text.length)) }));
      const bad = (w: string): boolean => fairWords.some((a) => sameWord(a, w) || overlaps(a, w)) || around.some((g) => phrases.fits(g.before, w, g.after));
      const extra: string[] = [];
      for (const x of shuffled(near.length ? near : m.verses.filter((y) => y.id !== v.id), m.rng)) {
        if (extra.length === 2) break;
        if (m.glued.has(x.id)) continue;
        for (const w of shuffled(cleanTokens(tokens(x.text)).map((t) => t.word).filter((t): t is string => !!t && m.lx.isContent(t) && t.length > 3 && /^\p{Ll}/u.test(t) && !own.has(words(t)[0] ?? '')), m.rng)) {
          if (extra.includes(w) || bad(w) || extra.some((e) => overlaps(e, w)) || DIVINE_WORD.test(w) || /^(god|lord|jehovah)$/i.test(w)) continue;
          extra.push(w);
          break;
        }
      }
      bank = shuffled([...answers, ...extra], m.rng);
    }
    m.saw(v.id, `blanks-${help}`);
    return {
      id: `blanks.${v.id}.${help}`, kind: 'blanks', form: 'blanks', tier: TIER[help], maker: 'blanks', prompt: 'blanks', ask,
      verses: [{ start: v.id, end: v.id }], tokens: out, blanks: answers, help, ...(bank ? { bank } : {}),
      ...(help !== 'bank' || m.harder ? { harder: true } : {}),
    };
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
