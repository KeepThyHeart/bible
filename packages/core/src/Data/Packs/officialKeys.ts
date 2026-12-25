/**
 * Hex-encoded Ed25519 public keys pinned as official (catalogs and `.biblepack`s).
 * Moved from apps/desktop/electron/services/trustedCatalogKeys.ts; desktop re-exports it.
 * See that file's header for the rotation procedure.
 */
export const OFFICIAL_PUBLIC_KEYS: readonly string[] = [
  // Retired (can no longer sign); kept so already-published catalogs verify.
  '1968a4c09125a7e6c0fc3e60b3437b6d2d239766af500d5d4dbf992ccd95f59b',
  // YubiKey 5 NFC - generated on-key. Current signing key.
  '0dfb2e46dfa663c2f51a33bb2fba69c75b95b60473f73fee2b0d75057178d307',
];
