/**
 * Ed25519 signature verification for offline `.biblepack` manifests.
 *
 * A `.biblepack` is a `.zip` carrying, at its root:
 *   - `pack.json`     - the manifest: which module files it bundles, their
 *                       exact size and SHA-256, in the same JSON shape
 *                       `scripts/build-module-pack.js` writes.
 *   - `pack.json.sig` - optional. Same shape as `catalog.json.sig`
 *                       (`CatalogSignatureVerifier`): a primary signature plus
 *                       an optional `signatures[]` for key rotation.
 *
 * ## Why a pack signature can never verify as a catalog signature (or vice versa)
 *
 * A catalog signature is Ed25519 over `sha256(catalog bytes)` - exactly 32
 * bytes, no prefix. A pack signature is Ed25519 over
 * `sha256(PACK_MANIFEST_SIGNATURE_DOMAIN + manifest bytes)`: a different
 * 32-byte digest, because the domain prefix changes the hash input even when
 * the remaining bytes are identical. Since Ed25519 signs the digest it is
 * given, a signature produced for one digest cannot verify against the other,
 * however the manifest was crafted. This mirrors the domain separation
 * `CatalogKeyVouches.ts` uses for vouch messages (see its module doc), applied
 * to a hashed message instead of a text one. `scripts/yubikey-sign.py`'s
 * `sign-pack` builds the identical digest byte for byte.
 *
 * ## Trust
 *
 * A pack is trusted exactly like a catalog: the signer must be one of the
 * pinned official keys (or a key the user separately approved for that scope
 * via a vouch - see `ApprovedCatalogKeys.ts`). There is no per-pack
 * trust-on-first-use, because a `.biblepack` has no stable "source" to record
 * a key against the way a catalog URL does - every check is against the
 * install's current official trust set.
 *
 * ## What "verified" does NOT check
 *
 * Verifying the manifest's signature only proves the manifest itself (its
 * list of paths/sizes/hashes) has not been altered. It says nothing yet about
 * whether the archive's actual file bytes match that manifest - that
 * comparison happens in `ModulePackService.ts`, which hashes each module file
 * while extracting it and refuses the whole pack on any mismatch, an entry the
 * manifest does not list, or a listed entry that never appears.
 */

import { createHash } from 'crypto';
import {
  PACK_MANIFEST_SIGNATURE_DOMAIN,
  parsePackManifest,
  type PackManifest,
  type PackManifestParseResult,
  type PackManifestModuleEntry,
} from '@bible/core/Data/Packs/packManifest';
import type { PackSignatureResult, PackSignatureStatus } from '@bible/core/Data/Packs/packSignature';
import { readSignatureEntries, verifyDigestAgainstEntries } from './CatalogSignatureVerifier';

// The manifest format, constants, parser and types live in @bible/core (shared with the phone).
export {
  PACK_MANIFEST_FORMAT,
  PACK_MANIFEST_SIGNATURE_DOMAIN,
  PACK_MANIFEST_FILENAME,
  PACK_SIGNATURE_FILENAME,
  MAX_PACK_MANIFEST_BYTES,
  MAX_PACK_SIGNATURE_BYTES,
  MAX_PACK_MANIFEST_MODULES,
  parsePackManifest,
} from '@bible/core/Data/Packs/packManifest';
export type { PackManifest, PackManifestParseResult, PackManifestModuleEntry };
export type { PackSignatureResult, PackSignatureStatus };

/** The exact bytes a pack manifest signature covers. */
export function packManifestDigest(manifestBytes: Buffer): Buffer {
  return createHash('sha256')
    .update(Buffer.concat([Buffer.from(PACK_MANIFEST_SIGNATURE_DOMAIN, 'utf-8'), manifestBytes]))
    .digest();
}

/** `<first 8 hex><…><last 8 hex>` - enough to recognize a key without printing all 64 characters. */
function fingerprint(publicKeyHex: string): string {
  return `${publicKeyHex.slice(0, 8)}…${publicKeyHex.slice(-8)}`;
}

/**
 * Verify a `.biblepack`'s manifest and its detached signature.
 *
 * @param manifestBytes  - Exact bytes of `pack.json` as read from the archive,
 *                         or undefined if the archive carries no such entry.
 * @param signatureBytes - Exact bytes of `pack.json.sig`, or undefined.
 * @param trustedKeys    - Keys trusted for packs (the pinned official keys
 *                         plus any the user approved for that scope).
 */
export function verifyPackManifestSignature(
  manifestBytes: Buffer | undefined,
  signatureBytes: Buffer | undefined,
  trustedKeys: readonly string[],
): PackSignatureResult {
  // `scripts/build-module-pack.js` always writes `pack.json` and adds
  // `pack.json.sig` only when the publisher signed it - so "manifest present,
  // no signature" is the ordinary shape of an unsigned pack, not a
  // half-broken one, and gets the soft (confirmable) `unsigned` outcome. A
  // `.sig` with no manifest to check it against has no legitimate origin -
  // nothing produces that shape - so it is treated as tampering (`invalid`,
  // no override) rather than "unsigned".
  if (signatureBytes === undefined) {
    return {
      status: 'unsigned',
      message: 'This pack is not signed. It has not been tampered with in a way this app can detect either way.',
    };
  }
  if (manifestBytes === undefined) {
    return {
      status: 'invalid',
      message: 'This pack carries pack.json.sig with no pack.json to verify it against.',
    };
  }

  let parsedManifest: unknown;
  try {
    parsedManifest = JSON.parse(manifestBytes.toString('utf-8'));
  } catch (err) {
    return { status: 'invalid', message: `pack.json is not valid JSON: ${(err as Error).message}` };
  }
  const manifestResult = parsePackManifest(parsedManifest);
  if (!manifestResult.ok) {
    return { status: 'invalid', message: `pack.json is malformed: ${manifestResult.error}` };
  }

  let parsedSignature: unknown;
  try {
    parsedSignature = JSON.parse(signatureBytes.toString('utf-8'));
  } catch (err) {
    return { status: 'invalid', message: `pack.json.sig is not valid JSON: ${(err as Error).message}` };
  }
  const entries = readSignatureEntries(parsedSignature);
  if (typeof entries === 'string') {
    return { status: 'invalid', message: entries };
  }

  const digest = packManifestDigest(manifestBytes);
  let check;
  try {
    check = verifyDigestAgainstEntries(digest, entries);
  } catch (err) {
    return { status: 'invalid', message: `pack.json.sig could not be verified: ${(err as Error).message}` };
  }
  if (!check.valid) {
    return {
      status: 'invalid',
      publicKey: check.publicKey,
      manifest: manifestResult.manifest,
      message: 'pack.json.sig does not match pack.json — the pack may have been tampered with.',
    };
  }

  const trustedSigner = check.signers.find((signer) =>
    trustedKeys.some((key) => key.toLowerCase() === signer.toLowerCase()),
  );
  if (trustedSigner !== undefined) {
    return {
      status: 'verified',
      manifest: manifestResult.manifest,
      publicKey: trustedSigner,
      signers: check.signers,
      message: 'Verified: signed by Keep Thy Heart.',
    };
  }

  return {
    status: 'untrusted',
    manifest: manifestResult.manifest,
    signers: check.signers,
    publicKey: check.signers[0],
    message: `Signed, but not by a key this app trusts (${fingerprint(check.signers[0])}).`,
  };
}
