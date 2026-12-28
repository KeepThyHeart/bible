/** Made `blanks` questions (design section 2): a verse with words hidden, helped by a bank, first letters, nothing, or the whole verse. */
import { shuffled, weightedPick } from '../../Exercises/rng';
import type { Rng } from '../../Exercises/rng';
import { normalizeWord } from '../../Exercises/words';
import { tokens, wordKey } from '../../Quiz/Practice/textSplit';
import type { Token } from '../../Quiz/Practice/textSplit';
import type { BlanksPlay, BlankToken } from '../play';
import { rangesContain } from '../ranges';
import type { BlankHelp, VerseId } from '../types';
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
export function regenerateBlanks(q: BlanksPlay, attempt: number, rng: Rng): BlanksPlay | null {
  if (q.help === 'verse') return null;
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
