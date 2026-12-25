/** Splitting verse text into phrases (Put in order, inside a verse) and words (Fill in the blanks). Any script. */
import { MAX_PHRASES } from './rules';

type Segmenter = new (l?: string, o?: { granularity: string }) => {
  segment(s: string): Iterable<{ segment: string; isWordLike?: boolean }>;
};
const SegmenterCtor = (Intl as { Segmenter?: Segmenter }).Segmenter;

const isSpaced = (text: string): boolean => /\s/.test(text.trim());

function graphemes(text: string): string[] {
  if (SegmenterCtor) return Array.from(new SegmenterCtor(undefined, { granularity: 'grapheme' }).segment(text), (s) => s.segment);
  return Array.from(text);
}

/** Merge the shortest neighbouring pair until at most `max` pieces are left. */
function mergeDown(pieces: string[], max: number, join: string): string[] {
  const out = [...pieces];
  while (out.length > max) {
    let best = 0;
    for (let i = 1; i + 1 < out.length; i++) {
      if (out[i]!.length + out[i + 1]!.length < out[best]!.length + out[best + 1]!.length) best = i;
    }
    out.splice(best, 2, `${out[best]}${join}${out[best + 1]}`);
  }
  return out;
}

/**
 * Phrases of a verse, in order: split after clause punctuation (any script); when that gives fewer than three,
 * even chunks of words (or of characters, for unspaced scripts). At most {@link MAX_PHRASES}.
 */
export function phrases(text: string): string[] {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return [];
  const spaced = isSpaced(t);
  const join = spaced ? ' ' : '';
  let parts = spaced
    ? t.split(/(?<=[,;:\u060C\u061B\u3001\uFF0C\uFF1B\uFF1A\u0964])\s+/u)
    : t.split(/(?<=[\u3001\uFF0C\uFF1B\uFF1A\u3002,;:])/u);
  parts = parts.map((p) => p.trim()).filter(Boolean);
  if (parts.length < 3) {
    const units = spaced ? t.split(' ') : graphemes(t);
    const size = Math.max(spaced ? 2 : 3, Math.ceil(units.length / 4));
    parts = [];
    for (let i = 0; i < units.length; i += size) parts.push(units.slice(i, i + size).join(join));
  }
  return mergeDown(parts, MAX_PHRASES, join);
}

/** One token of a verse: a word (that may be blanked) or the text around it. */
export interface Token {
  text: string;
  /** The word without surrounding punctuation; set only for tokens that may be blanked. */
  word?: string;
}

const STRIP = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}'\u2019]+$/gu;

/** Tokens of a verse, in order; their texts joined give the verse back. */
export function tokens(text: string): Token[] {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!isSpaced(t) && SegmenterCtor) {
    const out: Token[] = [];
    for (const s of new SegmenterCtor(undefined, { granularity: 'word' }).segment(t)) {
      out.push(s.isWordLike && graphemes(s.segment).length >= 2 ? { text: s.segment, word: s.segment } : { text: s.segment });
    }
    return out;
  }
  const out: Token[] = [];
  const parts = t.split(/(\s+)/);
  for (const p of parts) {
    if (!p) continue;
    if (/^\s+$/.test(p)) { out.push({ text: p }); continue; }
    const word = p.replace(STRIP, '');
    if (graphemes(word).length > 2) {
      const at = p.indexOf(word);
      if (at > 0) out.push({ text: p.slice(0, at) });
      out.push({ text: word, word });
      if (at + word.length < p.length) out.push({ text: p.slice(at + word.length) });
    } else {
      out.push({ text: p });
    }
  }
  return out;
}

/** The words of a verse that may be blanked, as plain strings. */
export function blankableWords(text: string): string[] {
  return tokens(text).filter((t) => t.word).map((t) => t.word!);
}

/** Case-insensitive comparison key of a word. */
export const wordKey = (w: string): string => w.toLocaleLowerCase();
