/**
 * The phone's module registry: an in-memory `MainDatabase` (schema from core) rebuilt from the module files in the
 * pool. There is no second persistent registry to drift: every start (and every rescan after an import or a
 * removal) reads each file's `module_info` once and inserts a `module_metadata` row.
 *
 * It also seeds `bible_book` and `chapter_info` (KJV versification) because the services read the book list from
 * the main database, and a phone has no shipped `main.db`.
 *
 * Files the device cannot use are listed with a state and a reason but get NO `module_metadata` row, so no service
 * ever sees them: `unsupported` (compression this build cannot read, e.g. zstd with a dictionary) and `invalid`
 * (not a module, unreadable, or a duplicate of another module's identity).
 */
import { VERSE_COUNTS, getBookName, getSchemaSql, type Sync } from '@bible/core/browser';
import {
  BibleBookRepository,
  MODULE_TYPES,
  ModuleMetadata,
  ModuleMetadataRepository,
  normalizeModuleType,
  resolveModuleCodec,
  type IBibleBookRepository,
  type ICodecRegistry,
  type ModuleType,
} from './coreDeep';
import type { ModulePool } from './modulePool';

type ISql = Sync.ISql;

export type LocalModuleState = 'ok' | 'unsupported' | 'invalid';

/** What `local.status()` reports for each pool file. JSON-safe. */
export interface LocalModuleInfo {
  file: string;
  state: LocalModuleState;
  /** Why the module is unusable ("not supported on this device yet", ...). */
  reason?: string;
  abbreviation?: string;
  name?: string;
  type?: ModuleType;
  uuid?: string;
  language?: string;
  version?: string;
  sizeBytes: number;
}

export const UNSUPPORTED_ZSTD_DICTIONARY = 'This module is not supported on this device yet (it uses a compression this build cannot read).';

const GROUPS: Array<[number, number, string]> = [
  [1, 5, 'Law'],
  [6, 17, 'History'],
  [18, 22, 'Wisdom'],
  [23, 27, 'Major Prophets'],
  [28, 39, 'Minor Prophets'],
  [40, 43, 'Gospels'],
  [44, 44, 'History'],
  [45, 57, 'Pauline Epistles'],
  [58, 65, 'General Epistles'],
  [66, 66, 'Apocalyptic'],
];

function groupOf(book: number): string {
  return GROUPS.find(([a, b]) => book >= a && book <= b)?.[2] ?? 'Other';
}

/** Create the main schema and seed the 66 canonical books with their chapters. */
export function seedMainDatabase(sql: ISql): void {
  sql.execute(getSchemaSql('MainDatabase'));
  sql.transaction(() => {
    let absolute = 0;
    for (let book = 1; book <= 66; book++) {
      const counts = VERSE_COUNTS[book] ?? [];
      const total = counts.reduce((a, b) => a + b, 0);
      const res = sql.execute(
        `INSERT INTO bible_book (book_number, book_name, book_abbreviation, testament, book_group, chapter_count, verse_count)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [book, getBookName(book, 'long'), getBookName(book, 'short') ?? null, book <= 39 ? 'OT' : 'NT', groupOf(book), counts.length, total],
      );
      counts.forEach((n, i) => {
        sql.execute(
          'INSERT INTO chapter_info (book_id, chapter, verse_count, first_absolute_id, last_absolute_id) VALUES (?, ?, ?, ?, ?)',
          [res.lastInsertRowId ?? null, i + 1, n, absolute + 1, absolute + n],
        );
        absolute += n;
      });
    }
  });
}

interface ModuleInfoRow {
  module_uuid?: string | null;
  module_type?: string | null;
  abbreviation?: string | null;
  full_name?: string | null;
  language_code?: string | null;
  content_version?: string | null;
  version?: string | null;
  metadata?: string | null;
}

function parseMetadata(raw: unknown): Record<string, unknown> | undefined {
  if (typeof raw !== 'string' || raw === '') return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export class LocalRegistry {
  readonly metadata: ModuleMetadataRepository;
  readonly books: IBibleBookRepository;
  private infos: LocalModuleInfo[] = [];
  /** type -> lower-cased abbreviation -> file, for the usable modules. */
  private index = new Map<ModuleType, Map<string, { file: string; abbreviation: string }>>();

  /** `mainSql` must be an empty in-memory database. */
  constructor(private readonly mainSql: ISql) {
    seedMainDatabase(mainSql);
    this.metadata = new ModuleMetadataRepository(mainSql);
    this.books = new BibleBookRepository(mainSql);
  }

  /** Re-read every pool file. Connections opened for the scan are closed again. */
  rebuild(pool: ModulePool, codecs: ICodecRegistry): LocalModuleInfo[] {
    this.mainSql.execute('DELETE FROM module_metadata');
    this.index = new Map();
    this.infos = [];
    for (const file of pool.files()) {
      const { info, meta } = this.describe(pool, codecs, file);
      this.infos.push(info.state === 'ok' && meta ? this.register(info, meta) : info);
      pool.evict(file);
    }
    return this.status();
  }

  /**
   * Read a pool file's identity and say whether it is usable, WITHOUT registering it (an import validates its new copy
   * with this before the old one is replaced). `file` may be a physical side name; the result carries `logical`.
   */
  probe(pool: ModulePool, codecs: ICodecRegistry, file: string, logical = file): LocalModuleInfo {
    try {
      const { info } = this.describe(pool, codecs, file);
      return { ...info, file: logical };
    } finally {
      pool.evict(file);
    }
  }

  private describe(pool: ModulePool, codecs: ICodecRegistry, file: string): { info: LocalModuleInfo; meta?: ModuleInfoRow } {
    const base: LocalModuleInfo = { file, state: 'invalid', sizeBytes: 0 };
    try {
      const sql = pool.sql(file);
      base.sizeBytes = pool.sizeOf(file);
      const row = sql.queryOne<ModuleInfoRow>('SELECT * FROM module_info WHERE info_id = 1');
      if (!row || !row.module_uuid || !row.module_type) {
        return { info: { ...base, reason: 'This file is not a Bible module (no module information).' } };
      }
      const type = normalizeModuleType(String(row.module_type)) as ModuleType;
      if (!(MODULE_TYPES as readonly string[]).includes(type)) {
        return { info: { ...base, reason: `Unknown module type: ${String(row.module_type)}` } };
      }
      const abbreviation = String(row.abbreviation || file.replace(/(\.next)?\.db$/, ''));
      const name = String(row.full_name || abbreviation);
      const version = row.content_version ?? row.version ?? undefined;
      const described: LocalModuleInfo = {
        ...base,
        abbreviation,
        name,
        type,
        uuid: String(row.module_uuid),
        language: row.language_code ?? undefined,
        version: version ?? undefined,
      };
      const codec = resolveModuleCodec(sql, codecs);
      if (!codec.supported) return { info: { ...described, state: 'unsupported', reason: UNSUPPORTED_ZSTD_DICTIONARY } };
      return { info: { ...described, state: 'ok' }, meta: row };
    } catch (e) {
      return { info: { ...base, reason: `Cannot read this file: ${e instanceof Error ? e.message : String(e)}` } };
    }
  }

  private register(described: LocalModuleInfo, row: ModuleInfoRow): LocalModuleInfo {
    const { file, abbreviation, name, type, version } = described;
    let byAbbr = this.index.get(type!);
    if (byAbbr?.has(abbreviation!.toLowerCase())) {
      return { ...described, state: 'invalid', reason: `Another module already uses the abbreviation ${abbreviation}.` };
    }
    try {
      this.metadata.create(
        new ModuleMetadata({
          moduleUuid: described.uuid!,
          moduleType: type!,
          moduleName: name!,
          abbreviation: abbreviation!,
          version: version ?? undefined,
          languageCode: described.language,
          databasePath: file,
          sizeBytes: described.sizeBytes,
          metadata: parseMetadata(row.metadata) as never,
        }),
      );
    } catch {
      return { ...described, state: 'invalid', reason: `Another module already uses the identity of ${abbreviation}.` };
    }
    if (!byAbbr) this.index.set(type!, (byAbbr = new Map()));
    byAbbr.set(abbreviation!.toLowerCase(), { file, abbreviation: abbreviation! });
    return described;
  }

  /** Why `info` (a probed new copy) cannot be installed next to the other modules, or undefined. */
  conflictFor(info: LocalModuleInfo): string | undefined {
    if (!info.type || !info.abbreviation) return undefined;
    const other = this.index.get(info.type)?.get(info.abbreviation.toLowerCase());
    if (other && other.file !== info.file) return `Another module already uses the abbreviation ${info.abbreviation}.`;
    const dup = this.infos.find((i) => i.state === 'ok' && i.uuid === info.uuid && i.file !== info.file);
    return dup ? `Another module already uses the identity of ${info.abbreviation}.` : undefined;
  }

  status(): LocalModuleInfo[] {
    return this.infos.map((i) => ({ ...i }));
  }

  /** The pool file of a usable module (exact abbreviation first, then case-insensitive). */
  fileFor(type: ModuleType, abbreviation: string): string | null {
    const byAbbr = this.index.get(type);
    if (!byAbbr) return null;
    return byAbbr.get(String(abbreviation).toLowerCase())?.file ?? null;
  }

  /** Dictionary-style lookup that also accepts a bare file name (`strongsgreek` or `strongsgreek.db`). */
  fileForName(type: ModuleType, name: string): string | null {
    const direct = this.fileFor(type, name);
    if (direct) return direct;
    const stem = String(name).replace(/\.db$/i, '').toLowerCase();
    const byAbbr = this.index.get(type);
    if (!byAbbr) return null;
    for (const { file } of byAbbr.values()) {
      if (file.replace(/\.db$/i, '').toLowerCase() === stem) return file;
    }
    return null;
  }

  /** The first usable file of a type, in the order the metadata repository lists them. */
  firstFile(type: ModuleType): string | null {
    for (const m of this.metadata.getByType(type)) {
      const f = m.abbreviation ? this.fileFor(type, m.abbreviation) : null;
      if (f) return f;
    }
    return null;
  }
}
