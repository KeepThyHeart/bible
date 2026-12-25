/** Moved verbatim from apps/desktop/electron/services (ModulePackSignature, CatalogSignatureVerifier). Pure. */
import type { CatalogSignatureEntry } from '../Core/CatalogTypes';

/** `format` every `.biblepack` manifest must declare. */
export const PACK_MANIFEST_FORMAT = 'keepthyheart.biblepack/1';

/**
 * Domain-separation prefix for the digest a pack manifest signature covers:
 * `sha256(PACK_MANIFEST_SIGNATURE_DOMAIN + manifestBytes)`. Keep this string
 * byte-for-byte identical to the one `scripts/yubikey-sign.py`'s `sign-pack`
 * builds - they are verified against each other, not against a shared
 * constant.
 */
export const PACK_MANIFEST_SIGNATURE_DOMAIN = 'keepthyheart.biblepack.manifest.v1\n';

/** Root-level filenames a `.biblepack` archive carries its manifest/signature under. */
export const PACK_MANIFEST_FILENAME = 'pack.json';
export const PACK_SIGNATURE_FILENAME = 'pack.json.sig';

/** Metadata files are small by nature; anything bigger is refused outright rather than trusted. */
export const MAX_PACK_MANIFEST_BYTES = 1 * 1024 * 1024;
export const MAX_PACK_SIGNATURE_BYTES = 1 * 1024 * 1024;

/** Upper bound on modules one manifest may list - bounds verification cost. */
export const MAX_PACK_MANIFEST_MODULES = 500;

const PACK_ID_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/;
const SHA256_RE = /^[0-9a-f]{64}$/i;
const LANGUAGE_TAG_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z]{4})?(?:-(?:[A-Za-z]{2}|\d{3}))?$/;
const MODULE_FILE_RE = /\.db(\.gz)?$/i;
const MAX_TEXT_FIELD_LENGTH = 500;


export const MAX_CATALOG_SIGNATURES = 8;

const SHAPE_ERROR =
  'Catalog signature has an invalid shape (expected publicKey, signature, ' +
  'algorithm: "ed25519-sha256").';

export interface PackManifestModuleEntry {
  /** POSIX-style, relative, no `..` segments; names a `*.db`/`*.db.gz` archive entry. */
  path: string;
  /** Lowercase hex SHA-256 of the file's exact bytes. */
  sha256: string;
  size_bytes: number;
}

export interface PackManifest {
  format: string;
  pack_id: string;
  name: string;
  version: string;
  languages: string[];
  created?: string;
  modules: PackManifestModuleEntry[];
}

export type PackManifestParseResult =
  | { ok: true; manifest: PackManifest }
  | { ok: false; error: string };

function isNonEmptyString(value: unknown, maxLength = MAX_TEXT_FIELD_LENGTH): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength;
}

/** POSIX-relative, no leading `/`, no `..` segment, no backslash, `*.db`/`*.db.gz`. */
function isValidPackModulePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 500) return false;
  if (value.startsWith('/') || value.includes('\\')) return false;
  if (!MODULE_FILE_RE.test(value)) return false;
  const segments = value.split('/');
  return segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

/**
 * Validate a parsed `pack.json` document.
 *
 * Every field is checked before any is read, the same discipline
 * `StarterPackTypes.ts#parseStarterPack` applies to catalog JSON - `pack.json`
 * sits inside an untrusted archive and must never be read field-by-field
 * before its shape is known.
 */
export function parsePackManifest(raw: unknown): PackManifestParseResult {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: 'pack.json must be a JSON object.' };
  }
  const doc = raw as Record<string, unknown>;

  if (doc.format !== PACK_MANIFEST_FORMAT) {
    return { ok: false, error: `pack.json "format" must be "${PACK_MANIFEST_FORMAT}".` };
  }
  if (!isNonEmptyString(doc.pack_id, 100) || !PACK_ID_RE.test(doc.pack_id)) {
    return { ok: false, error: '"pack_id" must be a short lowercase slug ([a-z0-9._-], starting alphanumeric).' };
  }
  if (!isNonEmptyString(doc.name) || !isNonEmptyString(doc.version, 100)) {
    return { ok: false, error: '"name" and "version" must be non-empty strings.' };
  }
  if (doc.created !== undefined && (typeof doc.created !== 'string' || Number.isNaN(Date.parse(doc.created)))) {
    return { ok: false, error: '"created", when present, must be a parseable ISO-8601 timestamp.' };
  }

  if (!Array.isArray(doc.languages) || doc.languages.length === 0) {
    return { ok: false, error: '"languages" must be a non-empty array of BCP-47 tags.' };
  }
  if (!doc.languages.every((tag) => typeof tag === 'string' && LANGUAGE_TAG_RE.test(tag))) {
    return { ok: false, error: '"languages" contains a value that is not a recognised BCP-47 tag.' };
  }

  if (!Array.isArray(doc.modules) || doc.modules.length === 0) {
    return { ok: false, error: '"modules" must be a non-empty array - an empty pack has nothing to install.' };
  }
  if (doc.modules.length > MAX_PACK_MANIFEST_MODULES) {
    return { ok: false, error: `"modules" may list at most ${MAX_PACK_MANIFEST_MODULES} files.` };
  }

  const modules: PackManifestModuleEntry[] = [];
  const seenPaths = new Set<string>();
  for (const [index, entry] of doc.modules.entries()) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return { ok: false, error: `modules[${index}] must be a JSON object.` };
    }
    const m = entry as Record<string, unknown>;
    if (!isValidPackModulePath(m.path)) {
      return { ok: false, error: `modules[${index}].path is not a valid relative *.db/*.db.gz path.` };
    }
    if (seenPaths.has(m.path)) {
      return { ok: false, error: `modules[${index}].path duplicates an earlier entry.` };
    }
    if (typeof m.sha256 !== 'string' || !SHA256_RE.test(m.sha256)) {
      return { ok: false, error: `modules[${index}].sha256 must be a 64-character hex SHA-256 digest.` };
    }
    if (!Number.isInteger(m.size_bytes) || (m.size_bytes as number) <= 0) {
      return { ok: false, error: `modules[${index}].size_bytes must be a positive integer.` };
    }
    seenPaths.add(m.path);
    modules.push({ path: m.path, sha256: (m.sha256 as string).toLowerCase(), size_bytes: m.size_bytes as number });
  }

  return {
    ok: true,
    manifest: {
      format: doc.format,
      pack_id: doc.pack_id,
      name: doc.name,
      version: doc.version,
      languages: doc.languages as string[],
      created: doc.created as string | undefined,
      modules,
    },
  };
}


/**
 * The primary signature followed by any in `signatures`, or a message saying
 * why the document is malformed. One malformed entry fails the whole file:
 * publishing tooling never writes one, so it is either a bug to surface or an
 * attack.
 *
 * Exported so `ModulePackSignature.ts` can parse a `pack.json.sig` with the
 * exact same shape rules as a `catalog.json.sig` (both use
 * `CatalogSignatureEntry`/`signatures[]`) without duplicating them.
 */
export function readSignatureEntries(doc: unknown): CatalogSignatureEntry[] | string {
  if (!isRecord(doc)) return SHAPE_ERROR;

  const { signatures } = doc;
  if (signatures !== undefined && !Array.isArray(signatures)) {
    return 'Catalog signature "signatures" must be an array.';
  }

  const entries: unknown[] = [doc, ...((signatures as unknown[] | undefined) ?? [])];
  if (entries.length > MAX_CATALOG_SIGNATURES) {
    return `Catalog carries ${entries.length} signatures; at most ${MAX_CATALOG_SIGNATURES} are accepted.`;
  }

  for (const entry of entries) {
    const problem = entryProblem(entry);
    if (problem) return problem;
  }
  return entries as CatalogSignatureEntry[];
}

function entryProblem(entry: unknown): string | undefined {
  if (
    !isRecord(entry) ||
    typeof entry.publicKey !== 'string' ||
    typeof entry.signature !== 'string' ||
    entry.algorithm !== 'ed25519-sha256'
  ) {
    return SHAPE_ERROR;
  }
  if (!/^[0-9a-f]{64}$/i.test(entry.publicKey)) {
    return 'Catalog signature publicKey must be 64 hex characters (32-byte Ed25519 key).';
  }
  if (!/^[0-9a-f]{128}$/i.test(entry.signature)) {
    return 'Catalog signature must be 128 hex characters (64-byte Ed25519 signature).';
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

