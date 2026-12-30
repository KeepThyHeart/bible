// Reading and checking the blankable words (blanks/<book>.<section>.txt) and the hand-made slips of a section.
// Pure functions: no files, no databases. Used by section-checks.mjs (the rules), content-folder.mjs (the rows)
// and the content tools.
//
// A blanks line is the verse id and the verse text of the official Bible version with marks:
//   1001001 In the [beginning] [God+] created the [heaven+] and the [earth+].
// [word+] weight 3, [word] weight 2, [word-] weight 1. Only the word stands inside the brackets, punctuation outside.
// Slips are written with bars, in a section's `slips` map: "And I will bless | them that bless thee, | and curse him".

const LETTER = /[\p{L}\p{N}]/u;
const WORD = /^[\p{L}\p{N}](?:.*[\p{L}\p{N}])?$/u;

/** Words a slip may never end in: articles, prepositions and conjunctions. */
export const SLIP_NO_END = new Set(`a an the and or but nor if as than because lest that of in on at by for from to unto into upon with without among between through over under above before after about against toward towards within onto`.split(' '));

export const WEIGHT_OF = { '+': 3, '': 2, '-': 1 };
export const SIGN_OF = { 3: '+', 2: '', 1: '-' };

/** The text of a verse with whitespace collapsed (the form a blanks line is compared in). */
export const flat = (t) => String(t).replace(/\s+/g, ' ').trim();
export const tokensOf = (t) => flat(t).split(' ').filter(Boolean);
/** A token without the punctuation around it. */
export const bare = (tok) => String(tok).replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N}]+$/u, '');

/**
 * Parses the text of a blanks file. Returns `{ lines: [{ id, tokens, marks: [{ at, word, weight }] }], errors }`.
 * Errors are `{ line, id?, message }`; a line with an error is left out of `lines`.
 */
export function parseBlanks(text) {
  const lines = [], errors = [], seen = new Set();
  String(text).split(/\r?\n/).forEach((raw, n) => {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) return;
    const bad = (message, id) => errors.push({ line: n + 1, ...(id ? { id } : {}), message });
    const m = /^(\d{7,9})\s+(\S.*)$/.exec(line);
    if (!m) return bad('a line is the verse id, a space and the verse text');
    const id = Number(m[1]);
    if (seen.has(id)) return bad('verse appears twice', id);
    seen.add(id);
    const tokens = [], marks = [];
    let ok = true;
    for (const tok of m[2].split(/\s+/)) {
      if (!/[\[\]]/.test(tok)) { tokens.push(tok); continue; }
      const t = /^([^\[\]]*)\[([^\[\]]+?)([+-]?)\]([^\[\]]*)$/u.exec(tok);
      if (!t) { bad(`"${tok}" is not one whole word in brackets`, id); ok = false; break; }
      const [, pre, word, sign, post] = t;
      if (LETTER.test(pre) || LETTER.test(post) || !WORD.test(word)) { bad(`"${tok}": the brackets must hold one whole word, punctuation outside`, id); ok = false; break; }
      marks.push({ at: tokens.length, word, weight: WEIGHT_OF[sign] });
      tokens.push(`${pre}${word}${post}`);
    }
    if (ok) lines.push({ id, tokens, marks });
  });
  return { lines, errors };
}

/** One blanks line written back out: the verse tokens with the marks in brackets. */
export function writeBlanksLine(id, tokens, marks) {
  const at = new Map(marks.map((m) => [m.at, m]));
  const out = tokens.map((tok, i) => {
    const m = at.get(i);
    if (!m) return tok;
    const w = tok.indexOf(m.word);
    return `${tok.slice(0, w)}[${m.word}${SIGN_OF[m.weight]}]${tok.slice(w + m.word.length)}`;
  });
  return `${id} ${out.join(' ')}`;
}

/** Parses "a b | c d | e": `{ pieces: [[token]], tokens, cuts }`, `cuts` = the places of the words that begin a new slip (not the first). */
export function parseSlips(s) {
  const pieces = String(s).split('|').map((p) => tokensOf(p));
  const cuts = [];
  let n = 0;
  pieces.forEach((p, i) => { if (i > 0) cuts.push(n); n += p.length; });
  return { pieces, tokens: pieces.flat(), cuts };
}

/** The last word of a slip, bare and lower case. */
export const slipEnd = (piece) => bare(piece.at(-1) ?? '').toLowerCase();
