/**
 * Synodal <-> KJV verse mapping (display layer only).
 *
 * Storage is always KJV-numbered (see `docs/features/verse-identity.md`). A Bible
 * converted from the Russian Synodal numbering declares
 * `"display_versification": "synodal"` in `module_info.metadata`; the app then
 * uses this table to *show* Synodal numbers for that Bible. Nothing is stored in
 * Synodal numbering.
 *
 * The data file `synodal-kjv.json` is generated from SWORD's own Synodal canon and
 * its KJV mapping (`canon_synodal.h` + `VersificationMgr::translateVerse`); the
 * `source` block in the file records the exact version. The bible-scripts
 * converter reads the same file, so the converter and the app cannot disagree.
 *
 * Verse ids on both sides use `book*1_000_000 + chapter*1_000 + verse` with the
 * KJV book numbers 1-66. Verse 0 is a title (a Psalm superscription, or the
 * heading of Song of Songs 1), never a numbered verse.
 */
import tableJson from './synodal-kjv.json';
import { VERSE_COUNTS } from '../Core/VerseCounts';

export interface VersificationGroup {
  /** Synodal verse ids, ascending. */
  readonly synodal: readonly number[];
  /** KJV verse ids, ascending. */
  readonly kjv: readonly number[];
}

export interface VersificationTable {
  readonly description: string;
  readonly source: Readonly<Record<string, string>>;
  readonly conventions: Readonly<Record<string, string>>;
  /** Synodal verse count per chapter, keyed by KJV book number. */
  readonly synodalVerseCounts: Readonly<Record<string, readonly number[]>>;
  /** Every correspondence that is not "same id on both sides". */
  readonly groups: readonly VersificationGroup[];
  /** Synodal verses with no KJV counterpart (not stored in KJV-id modules). */
  readonly synodalOnly: readonly number[];
  /** Synodal verses mapped to deuterocanonical books, as inclusive id ranges, by OSIS book. */
  readonly omitted: Readonly<Record<string, readonly (readonly [number, number])[]>>;
  /** KJV verses that no Synodal verse reaches. */
  readonly kjvWithoutSynodal: readonly number[];
  /** Hand-checked fixes applied on top of SWORD's output (already folded into `groups`). */
  readonly corrections?: readonly { readonly reason: string; readonly verses: readonly (readonly [number, readonly number[]])[] }[];
}

/** Which numbering a module wants displayed. Absent means KJV (no change). */
export type DisplayVersification = 'kjv' | 'synodal';

const splitId = (id: number): [number, number, number] => [
  Math.floor(id / 1_000_000),
  Math.floor((id % 1_000_000) / 1_000),
  id % 1_000,
];

/**
 * Checks a table's internal consistency against the KJV verse counts.
 * Returns a list of problems; empty means valid.
 */
export function validateVersificationTable(
  table: VersificationTable,
  kjvCounts: Readonly<Record<number, readonly number[]>> = VERSE_COUNTS
): string[] {
  const errors: string[] = [];
  const synExists = (id: number): boolean => {
    const [b, c, v] = splitId(id);
    const counts = table.synodalVerseCounts[String(b)];
    return !!counts && c >= 1 && c <= counts.length && v >= 0 && v <= counts[c - 1];
  };
  const kjvExists = (id: number, allowTitle: boolean): boolean => {
    const [b, c, v] = splitId(id);
    const counts = kjvCounts[b];
    if (!counts || c < 1 || c > counts.length) return false;
    return (allowTitle && v === 0) || (v >= 1 && v <= counts[c - 1]);
  };

  const kjvSeen = new Map<number, number>();
  const synSeen = new Map<number, number>();
  table.groups.forEach((g, i) => {
    if (g.synodal.length === 0 || g.kjv.length === 0) errors.push(`group ${i} has an empty side`);
    for (const s of g.synodal) {
      if (!synExists(s)) errors.push(`group ${i}: Synodal ${s} is not in the Synodal canon`);
      if (synSeen.has(s)) errors.push(`Synodal ${s} is in groups ${synSeen.get(s)} and ${i}`);
      synSeen.set(s, i);
    }
    for (const k of g.kjv) {
      if (!kjvExists(k, true)) errors.push(`group ${i}: KJV ${k} is not a KJV verse`);
      if (kjvSeen.has(k)) errors.push(`KJV ${k} is reached by groups ${kjvSeen.get(k)} and ${i}`);
      kjvSeen.set(k, i);
    }
  });

  const special = new Set<number>(table.synodalOnly);
  for (const ranges of Object.values(table.omitted)) {
    for (const [from, to] of ranges) for (let id = from; id <= to; id++) special.add(id);
  }
  for (const s of table.synodalOnly) {
    if (!synExists(s)) errors.push(`synodalOnly ${s} is not in the Synodal canon`);
    if (synSeen.has(s)) errors.push(`synodalOnly ${s} is also in a group`);
  }

  // Every Synodal verse is grouped, special, or maps to the same KJV id (which
  // must exist and must not be claimed by a group).
  for (const [bookKey, counts] of Object.entries(table.synodalVerseCounts)) {
    const book = Number(bookKey);
    counts.forEach((max, ci) => {
      for (let v = 1; v <= max; v++) {
        const id = book * 1_000_000 + (ci + 1) * 1_000 + v;
        if (synSeen.has(id) || special.has(id)) continue;
        if (!kjvExists(id, false)) errors.push(`Synodal ${id} has no mapping and no same-numbered KJV verse`);
        else if (kjvSeen.has(id)) errors.push(`KJV ${id} is reached twice (identity and group ${kjvSeen.get(id)})`);
      }
    });
  }
  for (const k of table.kjvWithoutSynodal) {
    if (kjvSeen.has(k)) errors.push(`kjvWithoutSynodal ${k} is reached by a group`);
  }
  return errors;
}

/**
 * Converts between Synodal and KJV verse ids using a {@link VersificationTable}.
 */
export class VersificationMapper {
  private readonly synToGroup = new Map<number, VersificationGroup>();
  private readonly kjvToGroup = new Map<number, VersificationGroup>();
  private readonly synodalOnly: ReadonlySet<number>;
  private readonly kjvWithout: ReadonlySet<number>;

  constructor(private readonly table: VersificationTable) {
    for (const g of table.groups) {
      for (const s of g.synodal) this.synToGroup.set(s, g);
      for (const k of g.kjv) this.kjvToGroup.set(k, g);
    }
    this.synodalOnly = new Set(table.synodalOnly);
    this.kjvWithout = new Set(table.kjvWithoutSynodal);
  }

  /** KJV verse ids (possibly including a verse-0 title) for a Synodal verse; [] when it has none. */
  synodalToKjv(synodalId: number): number[] {
    const g = this.synToGroup.get(synodalId);
    if (g) return [...g.kjv];
    if (this.synodalOnly.has(synodalId) || this.isOmitted(synodalId)) return [];
    return [synodalId];
  }

  /**
   * Synodal verse ids (possibly including a verse-0 title) that a KJV verse
   * shows as; [] when SWORD's table has no Synodal counterpart.
   */
  kjvToSynodal(kjvId: number): number[] {
    const g = this.kjvToGroup.get(kjvId);
    if (g) return [...g.synodal];
    if (this.kjvWithout.has(kjvId)) return [];
    return [kjvId];
  }

  /** Synodal numbered verses (titles dropped) for a KJV verse. */
  kjvToSynodalVerses(kjvId: number): number[] {
    return this.kjvToSynodal(kjvId).filter((id) => id % 1_000 !== 0);
  }

  /** Number of chapters in a book in Synodal numbering. */
  chapterCount(book: number): number {
    return this.table.synodalVerseCounts[String(book)]?.length ?? 0;
  }

  /** Number of verses in a Synodal chapter (0 when unknown). */
  verseCount(book: number, chapter: number): number {
    return this.table.synodalVerseCounts[String(book)]?.[chapter - 1] ?? 0;
  }

  private isOmitted(id: number): boolean {
    for (const ranges of Object.values(this.table.omitted)) {
      for (const [from, to] of ranges) if (id >= from && id <= to) return true;
    }
    return false;
  }
}

/** The bundled Synodal table, typed. */
export const SYNODAL_KJV_TABLE = tableJson as unknown as VersificationTable;

let synodalMapper: VersificationMapper | null = null;

/** Shared mapper over the bundled Synodal table. */
export function getSynodalMapper(): VersificationMapper {
  synodalMapper ??= new VersificationMapper(SYNODAL_KJV_TABLE);
  return synodalMapper;
}

/**
 * Reads `display_versification` from a module's `metadata` (object or JSON
 * string). Unknown or absent values mean KJV.
 */
export function displayVersificationOf(metadata: unknown): DisplayVersification {
  let meta: unknown = metadata;
  if (typeof meta === 'string') {
    try {
      meta = JSON.parse(meta);
    } catch {
      return 'kjv';
    }
  }
  if (meta && typeof meta === 'object' && (meta as Record<string, unknown>).display_versification === 'synodal') {
    return 'synodal';
  }
  return 'kjv';
}
