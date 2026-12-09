/**
 * Treasury of Scripture Knowledge reference lists (task 0262).
 *
 * TSK writes the references under a keyword as one running string with English
 * book abbreviations and context carried forward:
 *
 *   "2; Ge 1:1; Pr 8:22-31; Eph 3:9; Heb 1:10; 7:3; 13:8"
 *   "1:14,18; Ge 22:12; Mr 12:6"
 *
 * A bare number is a verse of the chapter being studied, `C:V` is in the current
 * book (the studied book until a book is named, then the last book named), and
 * `,V` continues the last chapter. {@link parseTskReferenceList} turns such a string
 * into verse ranges so a non-English UI can show the references with its own
 * book names, without the English keywords.
 */

/** TSK's book abbreviations, by book number (1-66). Matching ignores case and a trailing period. */
const TSK_BOOKS: Record<string, number> = {};
[
  'Ge', 'Ex', 'Le', 'Nu', 'De', 'Jos', 'Jud', 'Ru', '1Sa', '2Sa', '1Ki', '2Ki', '1Ch', '2Ch', 'Ezr', 'Ne', 'Es',
  'Job', 'Ps', 'Pr', 'Ec', 'Ca', 'Isa', 'Jer', 'La', 'Eze', 'Da', 'Ho', 'Joe', 'Am', 'Ob', 'Jon', 'Mic', 'Na', 'Hab',
  'Zep', 'Hag', 'Zec', 'Mal', 'Mt', 'Mr', 'Lu', 'Joh', 'Ac', 'Ro', '1Co', '2Co', 'Ga', 'Eph', 'Php', 'Col',
  '1Th', '2Th', '1Ti', '2Ti', 'Tit', 'Phm', 'Heb', 'Jas', '1Pe', '2Pe', '1Jo', '2Jo', '3Jo', 'Jude', 'Re',
].forEach((abbr, i) => {
  TSK_BOOKS[abbr.toLowerCase()] = i + 1;
});
// Spellings that other TSK editions and the web copy use for the same books.
Object.assign(TSK_BOOKS, {
  gen: 1, exo: 2, lev: 3, num: 4, deu: 5, jos: 6, jdg: 7, rut: 8, '1sam': 9, '2sam': 10, '1kgs': 11, '2kgs': 12,
  '1chr': 13, '2chr': 14, neh: 16, est: 17, psa: 19, pro: 20, ecc: 21, son: 22, lam: 25, eze: 26, dan: 27, hos: 28,
  joel: 29, amo: 30, oba: 31, jnh: 32, mi: 33, nah: 34, zep: 36, hag: 37, zech: 38, mat: 40, mar: 41, mk: 41, luk: 42,
  jn: 43, joh: 43, act: 44, rom: 45, '1cor': 46, '2cor': 47, gal: 48, phil: 50, '1thess': 52, '2thess': 53, '1tim': 54,
  '2tim': 55, phlm: 57, jam: 59, '1pet': 60, '2pet': 61, '1john': 62, '2john': 63, '3john': 64, rev: 66,
});

/** One reference of a TSK list: whole verses `verseId` through `endVerseId` (the same id for a single verse). */
export interface TskReference {
  verseId: number;
  endVerseId: number;
}

/** Where the list is read from: the studied verse, which is what bare numbers and `C:V` are relative to. */
export interface TskContext {
  bookNumber: number;
  chapter: number;
}

const verseId = (book: number, chapter: number, verse: number): number => book * 1_000_000 + chapter * 1_000 + verse;

/** The book number for a TSK abbreviation ("Joh", "1Jo", "Re"), or undefined. */
export function tskBookNumber(abbreviation: string): number | undefined {
  return TSK_BOOKS[abbreviation.replace(/[.\s]/g, '').toLowerCase()];
}

/**
 * Parse one TSK reference string. Pieces it cannot read (editorial marks such as "*Gr:") are skipped.
 * A range that crosses chapters ("Ge 1:1-2:3") keeps its two ends. Whole chapters ("Ps 23") are not
 * single verses and are skipped as well.
 */
export function parseTskReferenceList(text: string, context: TskContext): TskReference[] {
  const out: TskReference[] = [];
  let book = context.bookNumber;
  let chapter = context.chapter;

  for (const rawSegment of text.split(';')) {
    let segment = rawSegment.trim().replace(/^\*+/, '');
    if (!segment) continue;

    const named = segment.match(/^([1-3]?\s?[A-Za-z]+)\.?\s+(\d.*)$/);
    if (named) {
      const n = tskBookNumber(named[1]);
      if (n === undefined) continue;
      book = n;
      chapter = 0;
      segment = named[2];
    } else if (/^[A-Za-z*]/.test(segment)) {
      continue; // editorial text, not a reference
    }

    // After a book name the segment is "C:V,V-V" or a lone "N" (a chapter of that book).
    let first = true;
    for (const piece of segment.split(',')) {
      const p = piece.trim();
      if (!p) continue;
      const cv = p.match(/^(\d+):(\d+)(?:-(?:(\d+):)?(\d+))?$/);
      if (cv) {
        chapter = Number(cv[1]);
        const start = verseId(book, chapter, Number(cv[2]));
        const endChapter = cv[3] ? Number(cv[3]) : chapter;
        const end = cv[4] ? verseId(book, endChapter, Number(cv[4])) : start;
        out.push({ verseId: start, endVerseId: end });
        chapter = endChapter;
        first = false;
        continue;
      }
      const v = p.match(/^(\d+)(?:-(\d+))?$/);
      if (!v) continue;
      if (chapter === 0) {
        // "Ps 23" / "Jude 3": a one-chapter book's verse, otherwise a whole chapter (skipped).
        if (first && ONE_CHAPTER_BOOKS.has(book)) {
          chapter = 1;
        } else {
          first = false;
          continue;
        }
      }
      const start = verseId(book, chapter, Number(v[1]));
      const end = v[2] ? verseId(book, chapter, Number(v[2])) : start;
      out.push({ verseId: start, endVerseId: end });
      first = false;
    }
  }
  return out;
}

/** Obadiah, Philemon, 2 John, 3 John, Jude: a bare number after the name is a verse. */
const ONE_CHAPTER_BOOKS = new Set([31, 57, 63, 64, 65]);

/** Every single verse id the references cover, in order and without repeats (a cross-chapter range keeps its two ends). */
export function tskReferenceVerseIds(refs: readonly TskReference[]): number[] {
  const seen = new Set<number>();
  const ids: number[] = [];
  const add = (id: number): void => {
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  };
  for (const r of refs) {
    const chapterStart = Math.floor(r.verseId / 1000);
    if (chapterStart === Math.floor(r.endVerseId / 1000)) {
      for (let id = r.verseId; id <= r.endVerseId; id++) add(id);
    } else {
      add(r.verseId);
      add(r.endVerseId);
    }
  }
  return ids;
}

/**
 * The reference strings of a TSK commentary entry (`<a href="...showRef...value=...">text</a>`), in order.
 * Everything else in the entry (the English keywords, chapter outlines) is dropped. The anchor's
 * `value` is used when present, since it is the unabbreviated source of the visible text.
 */
export function tskAnchorValues(html: string): string[] {
  const values: string[] = [];
  for (const m of html.matchAll(/<a\s[^>]*?href="([^"]*)"[^>]*>(.*?)<\/a>/gis)) {
    const value = /[?&]value=([^&"]*)/.exec(m[1]);
    let text = m[2].replace(/<[^>]*>/g, '');
    if (value) {
      try {
        text = decodeURIComponent(value[1].replace(/\+/g, ' '));
      } catch {
        /* keep the visible text */
      }
    }
    if (text.trim()) values.push(text.trim());
  }
  return values;
}

/** A TSK commentary entry as references only: the verse ids of all its references (see {@link tskAnchorValues}). */
export function tskEntryReferenceVerseIds(html: string, context: TskContext): number[] {
  const refs: TskReference[] = [];
  for (const value of tskAnchorValues(html)) refs.push(...parseTskReferenceList(value, context));
  return tskReferenceVerseIds(refs);
}
