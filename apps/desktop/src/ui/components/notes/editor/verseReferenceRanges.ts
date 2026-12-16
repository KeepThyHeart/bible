/**
 * Pure reference-range extraction for the notes editor.
 *
 * If `VerseReferencePlugin` scanned the document and built ProseMirror
 * decorations in a single step, the only way to ask "is there a verse
 * reference at this position?" would be to reach into the DecorationSet and
 * read `deco.type.attrs` - undocumented ProseMirror internals with no types.
 *
 * The scan is split out here instead: it produces typed `VerseRefRange[]`,
 * and the plugin builds decorations from that array. Every consumer that
 * needs to locate a reference (right-click menu, caret preview, expansion)
 * queries the ranges, not the decorations.
 *
 * Everything in this file is pure - no DOM, no layout, no ProseMirror view -
 * so it is directly unit-testable.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import {
  fromDisplayRanges,
  verseCount,
  type DisplayVersification,
  type ParsedReference,
  type ReferenceRange,
} from '@bible/core';
import { getLocalizedReferenceParser } from '../../../services/localizedReferenceParser';
import { getReferenceNumbering } from '../../../services/referenceNumbering';

/** A parse result (display numbering) as the engine range it names, or null when it has no chapter. */
function parsedToRange(p: ParsedReference, v: DisplayVersification): ReferenceRange | null {
  if (!p.book) return null;
  if (p.wholeBook) return { book: p.book, chapter: 1, wholeBook: true };
  if (!p.chapter) return null;
  const r: ReferenceRange = { book: p.book, chapter: p.chapter };
  if (p.verse === undefined) {
    // "Ps 9-10" parses as { chapter: 9, endVerse: 10 }: with no verse the end is a chapter.
    const endChapter = p.endChapter ?? p.endVerse;
    if (endChapter !== undefined && endChapter !== p.chapter) r.endChapter = endChapter;
    return r;
  }
  r.verse = p.verse;
  const endChapter = p.endChapter ?? p.chapter;
  if (p.endChapter !== undefined && p.endChapter !== p.chapter) {
    r.endChapter = p.endChapter;
    // "3:16-4" runs through the end of chapter 4.
    r.endVerse = p.endVerse ?? verseCountInNumbering(p.book, endChapter, v);
  } else if (p.endVerse !== undefined && p.endVerse !== p.verse) {
    r.endVerse = p.endVerse;
  }
  return r;
}

function verseCountInNumbering(book: number, chapter: number, v: DisplayVersification): number {
  // The last verse a reader of this numbering can name; clamped by the conversion anyway.
  return v === 'synodal' ? 999 : verseCount(book, chapter);
}

function rangeToParsed(r: ReferenceRange, originalText: string, template: ParsedReference): ParsedReference {
  const out: ParsedReference = { isValid: true, book: r.book as number, bookName: template.bookName, originalText };
  if (r.wholeBook) return { ...out, chapter: 1, wholeBook: true };
  out.chapter = r.chapter;
  if (r.verse !== undefined) out.verse = r.verse;
  if (r.endChapter !== undefined) out.endChapter = r.endChapter;
  if (r.endVerse !== undefined) out.endVerse = r.endVerse;
  return out;
}

/**
 * The single conversion point for a typed reference: a parse result read in
 * `numbering` becomes the KJV reference(s) it names (one per contiguous run:
 * Synodal Rom 14 is KJV Rom 14 and Rom 16:25-27). KJV numbering returns the
 * parse result untouched. Empty when it names nothing navigable (Ps 151).
 */
export function kjvParsedRefs(
  parsed: ParsedReference,
  numbering: DisplayVersification = getReferenceNumbering(),
): ParsedReference[] {
  if (numbering === 'kjv') return [parsed];
  if (!parsed.isValid) return [];
  const range = parsedToRange(parsed, numbering);
  if (!range) return [];
  return fromDisplayRanges([range], numbering).map(r => rangeToParsed(r, parsed.originalText, parsed));
}

/** A detected Bible reference and the document range it occupies. */
export interface VerseRefRange {
  /** ProseMirror position of the first character of the reference. */
  from: number;
  /** ProseMirror position immediately after the last character. */
  to: number;
  /** The exact document text covered by `[from, to)`. */
  text: string;
  /**
   * The parsed reference in KJV numbering (the first run when the typed
   * reference splits). `verse`/`endChapter`/`endVerse` may be absent.
   */
  ref: ParsedReference;
  /** Every KJV run the typed reference names (`ref` is the first). Absent = just `ref`. */
  refs?: ParsedReference[];
}

/** Every KJV reference a range names (`refs`, else just `ref`). */
export function refsOf(range: Pick<VerseRefRange, 'ref' | 'refs'>): ParsedReference[] {
  return range.refs ?? [range.ref];
}

/**
 * Scan a document for Bible references.
 *
 * Returns ranges in document order.
 *
 * Note that detection only ever sees a *single text node* at a time: a
 * reference split by a mark boundary (`John **3**:16`) becomes two or three
 * text nodes and is not detected at all. That is a pre-existing limitation of
 * `scanText`, but it is load-bearing here - because every range is contained
 * in one text node, a replacement over `[from, to)` can never straddle a node
 * boundary. Do not "fix" cross-node detection without revisiting that.
 */
export function findVerseReferenceRanges(doc: ProseMirrorNode): VerseRefRange[] {
  const ranges: VerseRefRange[] = [];

  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    const text = node.text;

    for (const match of getLocalizedReferenceParser().scanText(text)) {
      // For a text node, `pos` is the position immediately before the node,
      // so character offset i maps to pos + i exactly.
      const trimmed = trimRange(text, match.start, match.end);
      if (!trimmed) continue;

      // The one conversion point: what the reader typed (display numbering)
      // becomes KJV here, so every consumer below does KJV id maths.
      const kjv = kjvParsedRefs(match);
      if (kjv.length === 0) continue; // no KJV counterpart (Ps 151)

      ranges.push({
        from: pos + trimmed.start,
        to: pos + trimmed.end,
        text: text.slice(trimmed.start, trimmed.end),
        ref: kjv[0],
        ...(kjv.length > 1 ? { refs: kjv } : {}),
      });
    }
  });

  return ranges;
}

/**
 * Narrow a raw `scanText` match to the characters that actually form the
 * reference.
 *
 * `scanText` emits an extra result for each comma-continuation, so
 * `John 3:16, 17` yields a second match whose range covers `, 17` - leading
 * comma and space included. Underlining (and, later, replacing) that comma is
 * wrong, so strip any leading separator punctuation and surrounding
 * whitespace. Returns null if nothing is left.
 */
function trimRange(text: string, start: number, end: number): { start: number; end: number } | null {
  let s = start;
  let e = end;
  while (s < e && /[\s,;]/.test(text[s])) s++;
  while (e > s && /\s/.test(text[e - 1])) e--;
  return e > s ? { start: s, end: e } : null;
}

/**
 * The reference a position sits inside.
 *
 * A position exactly at `to` is *after* the reference, not in it - use
 * {@link findRangeEndingAt} or {@link findRangeAtCaret} for that case.
 */
export function findRangeContainingPos(ranges: readonly VerseRefRange[], pos: number): VerseRefRange | null {
  return ranges.find(r => pos >= r.from && pos < r.to) ?? null;
}

/** The reference that ends exactly at `pos` (i.e. the one just typed). */
export function findRangeEndingAt(ranges: readonly VerseRefRange[], pos: number): VerseRefRange | null {
  return ranges.find(r => r.to === pos) ?? null;
}

/**
 * The reference relevant to a caret at `pos` - inside it, or immediately
 * after it. Prefers a containing range over one merely ending at `pos`.
 */
export function findRangeAtCaret(ranges: readonly VerseRefRange[], pos: number): VerseRefRange | null {
  return findRangeContainingPos(ranges, pos) ?? findRangeEndingAt(ranges, pos);
}
