/**
 * Canonical content digest: `module_info.content_sha256` (task 0027, "Module
 * Format v2", revision 2, subtask F3, design doc §2.7).
 *
 * The point of this digest is that it is a property of a module's DECODED
 * content, not of its bytes on disk. Republishing the exact same content
 * under a different `module_info.compression` - `'none'` today, `'zstd'`
 * tomorrow - must not change the hash. See {@link computeContentSha256}'s doc
 * comment for the exact byte layout; this file is the one place that layout
 * is defined, and any reimplementation (a SWORD converter in `bible-scripts`,
 * a future F9 publisher) must match it exactly to produce the same hash for
 * the same content.
 */

// No `node:crypto` import: SHA-256 comes from an injected {@link Sha256Factory}
// (default: Node's crypto, resolved lazily through `process.getBuiltinModule`;
// the browser/phone build injects hash-wasm via {@link configureSha256Factory}).
// The marker constants below are `Uint8Array`, not `Buffer`: they run at module
// load, and the renderer/browser has no `Buffer` global.
import { ISql, SqlParameter, SqlRow } from '../Core/ISql';
import { ModuleType } from '../Core/Types';
import { CONTENT_MAP, ContentShape } from './ModuleFormat';
import { ContentCodecUnavailableError, ResolvedModuleCodec } from '../Access/Codec';

/** An incremental SHA-256 hasher. */
export interface Sha256Hasher {
  update(bytes: Uint8Array): void;
  /** Finish and return the 32 raw digest bytes. */
  digest(): Uint8Array;
}

/** Creates a fresh {@link Sha256Hasher}. Synchronous: async init (hash-wasm) happens before the factory is built. */
export interface Sha256Factory {
  create(): Sha256Hasher;
}

/** Node's `crypto`-backed factory. Resolves the module lazily, so importing this file touches no Node builtin. */
export function nodeSha256Factory(): Sha256Factory {
  return {
    create(): Sha256Hasher {
      const proc = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
      const crypto = proc?.getBuiltinModule?.('node:crypto') as typeof import('node:crypto') | undefined;
      if (!crypto) {
        throw new Error('No SHA-256 implementation available: call configureSha256Factory() first.');
      }
      const hash = crypto.createHash('sha256');
      return {
        update: bytes => {
          hash.update(bytes);
        },
        digest: () => new Uint8Array(hash.digest())
      };
    }
  };
}

let configuredFactory: Sha256Factory | null = null;

/**
 * Set the process-wide default SHA-256 factory (the browser build passes a
 * hash-wasm one after `await createSHA256()`). `null` restores the Node default.
 */
export function configureSha256Factory(factory: Sha256Factory | null): void {
  configuredFactory = factory;
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

const utf8 = new TextEncoder();

/** Same paging size `BaseModuleRepository`'s `streamContentDocuments` uses. */
const BATCH_SIZE = 500;

/** ASCII Record Separator - written once after each fully-hashed table/shape. */
// `Uint8Array`, not `Buffer`: these are built when the module is imported, and this
// file is reachable from the core barrel that the desktop renderer bundles, where
// `Buffer` does not exist (a blank window: "Buffer is not defined"). `hash.update`
// takes either, and the bytes are the same.
const TABLE_SEPARATOR = new Uint8Array([0x1e]);

/** NULL marker byte, per the digest's cell layout. */
const NULL_MARKER = new Uint8Array([0x00]);

/** "present" marker byte, per the digest's cell layout. */
const PRESENT_MARKER = new Uint8Array([0x01]);

/**
 * An 8-byte little-endian unsigned integer, per the digest's cell layout.
 *
 * `BigInt`, not `number`: a rowid or a byte length could in principle exceed
 * 32 bits, and the algorithm is specified as u64 - implemented as such even
 * though no real row in this app's data comes remotely close.
 */
function u64le(value: number): Uint8Array {
  const buf = new Uint8Array(8);
  new DataView(buf.buffer).setBigUint64(0, BigInt(value), true);
  return buf;
}

/**
 * Compute `module_info.content_sha256`: a SHA-256 digest over a module's
 * DECODED content, defined identically no matter which `module_info
 * .compression` the module was published under.
 *
 * ## Byte layout
 *
 * ```
 * digest = SHA-256 over, for each ContentShape in CONTENT_MAP[moduleType] in
 *          declared order,
 *          for each row of that shape's table ordered by its rowid column
 *          ascending (numeric):
 *            u64le(rowid) ‖ for each column in the shape's PROSE-THEN-INDEXED
 *            union (see below), in that order:
 *              0x00 if the cell is NULL, else
 *              0x01 ‖ u64le(utf8 byte length of the DECODED value) ‖
 *                utf8(DECODED value)
 *          then 0x1E (ASCII Record Separator) - once per shape, including
 *          after the LAST shape, not only at the very end.
 * Hex-lowercase, 64 characters.
 * ```
 *
 * ## The column union and its order
 *
 * A {@link ContentShape}'s `prose` and `indexed` arrays may overlap (e.g.
 * commentary's `content` is in both) or be disjoint (dictionary's `indexed`
 * is `['word','definition','usage_notes']`, `prose` is `['definition',
 * 'usage_notes']` - `word` is indexed but never compressed). Every column that
 * appears in EITHER array is hashed exactly once - never twice for a column
 * in both - and the order is:
 *
 *   1. `prose`, in its declared order;
 *   2. then `indexed`, in its declared order, skipping any column already
 *      included from `prose`.
 *
 * So dictionary hashes `definition, usage_notes, word` (not `word,
 * definition, usage_notes`, and not `definition, usage_notes` twice). This
 * order is part of the digest's specification, exactly as load-bearing as the
 * SHA-256 algorithm itself: two implementations that decode the same rows but
 * union the columns in a different order produce different, non-comparable
 * digests. Any reimplementation (a SWORD converter, a future publisher) MUST
 * reproduce "prose order, then indexed-not-already-included order" exactly.
 *
 * ## Which columns get decoded
 *
 * Only `prose` columns are ever run through {@link resolvedCodec}'s codec -
 * mirroring `BaseModuleRepository.text()`'s own rule that a `string` cell is
 * returned unchanged (a prose column may legitimately hold plain TEXT even in
 * a compressed module - the publisher keeps the compressed BLOB only where it
 * is actually smaller) and a `Uint8Array`/`Buffer` cell is decoded through the
 * resolved codec. A column that is `indexed` but NOT `prose` is never
 * compressed by this format and is read as plain TEXT directly, with no
 * attempt to decode it.
 *
 * `resolvedCodec.codec === null` (this reader has no codec for the module's
 * `compression`) is fine right up until a PROSE column's cell is actually a
 * BLOB that needs decoding - at that point this throws
 * {@link ContentCodecUnavailableError}, exactly the failure mode
 * `BaseModuleRepository.text()` already uses for the same situation. A module
 * with an unsupported codec but no compressed cells (e.g. every prose cell
 * happens to be short enough to have stayed TEXT) still digests cleanly.
 *
 * ## `byteLength`
 *
 * The UTF-8 byte length of the DECODED string (`Buffer.byteLength`/
 * `utf8.encode(value).length`), not its JS `.length` (UTF-16 code
 * unit / character count) - these differ for any non-ASCII content, and real
 * shipped content (interlinear, lexicons) includes Greek, Hebrew and accented
 * Latin where the difference matters.
 *
 * ## NULL vs `''`
 *
 * A NULL cell writes `0x00` and contributes nothing else. A present cell -
 * including an empty string - writes `0x01` then `u64le(0)` and zero content
 * bytes. The two are therefore never confusable in the digest, unlike a
 * scheme that just concatenated bytes with no NULL marker.
 *
 * ## `0x1E` per shape, including the last
 *
 * Read as "for each shape: hash its rows, then hash one `0x1E`" - applied to
 * EVERY shape, not only appended once at the very end. This is the reading
 * that makes the separator do real work: without a separator after every
 * shape (only a final trailing one, or none at all), two shapes whose row
 * sequences were concatenated with nothing between them could hash the same
 * as one shape whose rows happen to be a transposition of the two - the
 * separator is what makes each table's row sequence unambiguous inside the
 * overall byte stream. (Every module type shipped today has exactly one
 * `ContentShape`, so this distinction is currently unobservable in practice,
 * but the algorithm is implemented for the general case per the design doc's
 * "declared array order" instruction, and `contentDigest.test.ts` proves it
 * with a synthetic two-row-vs-two-shape case regardless.)
 *
 * ## Table/shape order and row order
 *
 * Shapes: `CONTENT_MAP[moduleType]`'s declared array order (today, at most one
 * shape per type). Rows within a shape: ordered by the shape's `rowid`
 * column, ascending, NUMERICALLY (every real rowid column is an `INTEGER
 * PRIMARY KEY`, which SQLite aliases to the built-in `rowid` - the same fact
 * `streamContentDocuments` relies on for its own paging) - matching
 * `BaseModuleRepository`'s own paged-read order.
 *
 * ## Empty `CONTENT_MAP` entry (`cross_reference`, `tag_graph`)
 *
 * Zero shapes are iterated, so the hash absorbs nothing before `.digest()` is
 * called: the result is exactly the SHA-256 of the empty input,
 * `e3b0c442...b855`. This is a deliberate, well-defined answer (these module
 * types carry no prose/indexed content in `CONTENT_MAP`'s sense - see
 * `CONTENT_MAP`'s own doc comment), not a silent failure mode: the well-known
 * empty-SHA-256 value is easy to recognise in a test or a log as "this type
 * has no content shape", rather than looking like a crash that happened to
 * return something.
 *
 * ## Streamed, never materialised
 *
 * Rows are read `BATCH_SIZE` (500) at a time via the same
 * `WHERE rowid > ? ORDER BY rowid LIMIT ?` paging `streamContentDocuments`
 * uses (`ISql` has no cursor primitive), and each cell's bytes are pushed
 * into the running `Hash` via `.update()` as soon as they are computed. At
 * most one batch of raw rows, and the current row's decoded value, are ever
 * resident at once - never a whole table or a whole module.
 *
 * ## Schema-drift defence
 *
 * `CONTENT_MAP`'s `prose`/`indexed` describe the CURRENT schema. A shipped
 * file can predate a column (the same drift `BaseModuleRepository
 * .buildIndexSource()` documents - e.g. `topical_nave.db`'s `topic` table has
 * no `content` column). The column union is filtered down to columns actually
 * present in the table (`PRAGMA table_info`), exactly like `buildIndexSource`
 * filters `indexed`; a column `CONTENT_MAP` expects but this file lacks
 * simply contributes nothing, rather than the digest throwing "no such
 * column" on a real, currently-shipped module. A table that does not exist AT
 * ALL still throws a normal "no such table" SQL error - that is a genuinely
 * malformed module for its declared type, not schema drift, and is left
 * unguarded on purpose, matching `buildIndexSource`'s own posture (it guards
 * columns, not table existence).
 *
 * @param sql The open module database.
 * @param moduleType This module's type - supplied by the caller, the same
 *        way `BaseModuleRepository.buildIndexTarget()` takes it as a
 *        parameter rather than reading `module_info.module_type`, since a
 *        caller (a repository, a CLI tool that already knows what kind of
 *        module it opened) always knows this independently of whether
 *        `module_info` itself is present or trustworthy.
 * @param resolvedCodec This module's resolved codec, from
 *        {@link resolveModuleCodec}. Taking the ALREADY-resolved codec here,
 *        rather than a raw {@link ICodecRegistry} that this function would
 *        resolve internally, is a deliberate fit with
 *        `BaseModuleRepository.moduleCodec()`'s existing lazy-resolve-once
 *        pattern: a repository that has already opened this module has
 *        already paid for the one `module_info` + `compression_dictionary`
 *        read codec resolution costs, and re-resolving here would be a second
 *        read of the same rows for no reason. A caller with only a raw
 *        registry (the CLI script in `scripts/module-digest.js`, or any other
 *        first-time caller) does exactly what `moduleCodec()` does: call
 *        `resolveModuleCodec(sql, registry)` once and pass the result in.
 * @param sha256 SHA-256 implementation; defaults to the one set with
 *        {@link configureSha256Factory}, else Node's crypto.
 * @returns 64 lowercase hex characters.
 */
export function computeContentSha256(
  sql: ISql,
  moduleType: ModuleType,
  resolvedCodec: ResolvedModuleCodec,
  sha256: Sha256Factory = configuredFactory ?? nodeSha256Factory()
): string {
  const hash = sha256.create();
  const shapes = CONTENT_MAP[moduleType];

  for (const shape of shapes) {
    hashShape(sql, shape, resolvedCodec, hash);
    hash.update(TABLE_SEPARATOR);
  }

  return toHex(hash.digest());
}

/** Columns actually present in `table` - see the "schema-drift defence" note above. */
function columnsOf(sql: ISql, table: string): Set<string> {
  // Table/column names interpolated below come only from CONTENT_MAP (a fixed
  // registry), never from caller input - the same posture `buildIndexSource`
  // and `resolveModuleCodec` document for their own interpolated identifiers.
  return new Set(
    sql.queryAll<{ name: string }>(`PRAGMA table_info(${table})`).map(row => row.name)
  );
}

/**
 * The deduplicated `prose`-then-`indexed` column order for one shape, filtered
 * to columns actually present in `table`. See {@link computeContentSha256}'s
 * "column union and its order" section - this is that rule's implementation.
 */
function digestColumns(shape: ContentShape, tableColumns: ReadonlySet<string>): string[] {
  const seen = new Set<string>();
  const columns: string[] = [];
  for (const column of [...shape.prose, ...shape.indexed]) {
    if (!seen.has(column) && tableColumns.has(column)) {
      seen.add(column);
      columns.push(column);
    }
  }
  return columns;
}

/**
 * Hash every row of one {@link ContentShape}'s table into `hash`, in rowid
 * order, `BATCH_SIZE` rows at a time. Does NOT write the trailing `0x1E` -
 * that is {@link computeContentSha256}'s job, once per shape.
 */
function hashShape(
  sql: ISql,
  shape: ContentShape,
  resolvedCodec: ResolvedModuleCodec,
  hash: Sha256Hasher
): void {
  const tableColumns = columnsOf(sql, shape.table);
  const proseColumns = new Set(shape.prose);
  const columns = digestColumns(shape, tableColumns);
  const rowidColumn = shape.rowid;
  const selectList = [rowidColumn, ...columns].join(', ');

  let cursor = 0;
  for (;;) {
    const rows = sql.queryAll<SqlRow>(
      `SELECT ${selectList} FROM ${shape.table} WHERE ${rowidColumn} > ? ORDER BY ${rowidColumn} LIMIT ?`,
      [cursor, BATCH_SIZE]
    );
    if (rows.length === 0) return;

    for (const row of rows) {
      hashRow(row, rowidColumn, columns, proseColumns, resolvedCodec, hash);
    }

    cursor = Number(rows[rows.length - 1][rowidColumn]);
    if (rows.length < BATCH_SIZE) return;
  }
}

/** Hash one content row's `rowid ‖ cell*` sequence into `hash`. */
function hashRow(
  row: SqlRow,
  rowidColumn: string,
  columns: readonly string[],
  proseColumns: ReadonlySet<string>,
  resolvedCodec: ResolvedModuleCodec,
  hash: Sha256Hasher
): void {
  hash.update(u64le(Number(row[rowidColumn])));

  for (const column of columns) {
    const raw = row[column];
    if (raw === null || raw === undefined) {
      hash.update(NULL_MARKER);
      continue;
    }

    const value = proseColumns.has(column)
      ? decodeProseCell(raw, resolvedCodec)
      : rawTextCell(raw);

    const bytes = utf8.encode(value);
    hash.update(PRESENT_MARKER);
    hash.update(u64le(bytes.length));
    hash.update(bytes);
  }
}

/**
 * Decode one PROSE cell. Mirrors `BaseModuleRepository.text()`'s rules
 * exactly (a `string` is returned unchanged - "mixed cells" in a compressed
 * module are legitimate; anything else is one bare codec frame, decoded
 * through the resolved codec, or {@link ContentCodecUnavailableError} if this
 * reader has none). `raw` is never `null` here - the caller checks that
 * first, so the cell is genuinely present.
 */
function decodeProseCell(raw: SqlParameter, resolvedCodec: ResolvedModuleCodec): string {
  if (typeof raw === 'string') {
    return raw;
  }
  const { codec, compression } = resolvedCodec;
  if (!codec) {
    throw new ContentCodecUnavailableError(compression);
  }
  // Every prose column is declared TEXT or holds a bare codec frame written
  // into that TEXT/BLOB cell - never a number or boolean. See ISql's
  // `SqlParameter` union and `BaseModuleRepository.text()`'s identical
  // `string | Uint8Array | null` narrowing.
  return codec.decode(raw as Uint8Array);
}

/**
 * Read one INDEXED-BUT-NOT-PROSE cell as plain TEXT, with no attempt to
 * decode it - such a column is never compressed by this format. `raw` is
 * never `null` here - the caller checks that first.
 */
function rawTextCell(raw: SqlParameter): string {
  // The schema declares this column TEXT; a non-string value here would be a
  // schema violation rather than something this format ever writes. Coerced
  // defensively rather than thrown, so a stray anomaly in one column does not
  // abort hashing the rest of a real, currently-shipped module.
  return typeof raw === 'string' ? raw : String(raw);
}
