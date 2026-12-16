/**
 * Async, platform-neutral `.biblepack` manifest verification (phone/web).
 * Mirrors desktop's `verifyPackManifestSignature` (ModulePackSignature.ts):
 * same statuses and messages. Crypto is injected so core keeps zero runtime deps
 * (pass `@noble/ed25519`'s `verifyAsync` and a SHA-256).
 */
import {
  PACK_MANIFEST_SIGNATURE_DOMAIN,
  parsePackManifest,
  readSignatureEntries,
  type PackManifest,
} from './packManifest';

export interface Ed25519 {
  verify(sig: Uint8Array, msg: Uint8Array, pub: Uint8Array): Promise<boolean>;
}

export type PackSignatureStatus = 'verified' | 'unsigned' | 'untrusted' | 'invalid';

export interface PackSignatureResult {
  status: PackSignatureStatus;
  manifest?: PackManifest;
  publicKey?: string;
  signers?: string[];
  message: string;
}

function fingerprint(publicKeyHex: string): string {
  return `${publicKeyHex.slice(0, 8)}…${publicKeyHex.slice(-8)}`;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** `sha256(PACK_MANIFEST_SIGNATURE_DOMAIN + manifestBytes)`. */
export async function packManifestDigestAsync(
  manifestBytes: Uint8Array,
  sha256: (b: Uint8Array) => Promise<Uint8Array>,
): Promise<Uint8Array> {
  const domain = new TextEncoder().encode(PACK_MANIFEST_SIGNATURE_DOMAIN);
  const joined = new Uint8Array(domain.length + manifestBytes.length);
  joined.set(domain, 0);
  joined.set(manifestBytes, domain.length);
  return sha256(joined);
}

export async function verifyPackManifestSignatureAsync(
  manifestBytes: Uint8Array | undefined,
  signatureBytes: Uint8Array | undefined,
  trustedKeys: readonly string[],
  ed: Ed25519,
  sha256: (b: Uint8Array) => Promise<Uint8Array>,
): Promise<PackSignatureResult> {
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
    parsedManifest = JSON.parse(new TextDecoder().decode(manifestBytes));
  } catch (err) {
    return { status: 'invalid', message: `pack.json is not valid JSON: ${(err as Error).message}` };
  }
  const manifestResult = parsePackManifest(parsedManifest);
  if (!manifestResult.ok) {
    return { status: 'invalid', message: `pack.json is malformed: ${manifestResult.error}` };
  }

  let parsedSignature: unknown;
  try {
    parsedSignature = JSON.parse(new TextDecoder().decode(signatureBytes));
  } catch (err) {
    return { status: 'invalid', message: `pack.json.sig is not valid JSON: ${(err as Error).message}` };
  }
  const entries = readSignatureEntries(parsedSignature);
  if (typeof entries === 'string') {
    return { status: 'invalid', message: entries };
  }

  const signers: string[] = [];
  let failedKey: string | undefined;
  try {
    const digest = await packManifestDigestAsync(manifestBytes, sha256);
    for (const entry of entries) {
      const ok = await ed.verify(hexToBytes(entry.signature), digest, hexToBytes(entry.publicKey));
      if (!ok) {
        failedKey = entry.publicKey;
        break;
      }
      signers.push(entry.publicKey);
    }
  } catch (err) {
    return { status: 'invalid', message: `pack.json.sig could not be verified: ${(err as Error).message}` };
  }
  if (failedKey !== undefined) {
    return {
      status: 'invalid',
      publicKey: failedKey,
      manifest: manifestResult.manifest,
      message: 'pack.json.sig does not match pack.json — the pack may have been tampered with.',
    };
  }

  const trustedSigner = signers.find((signer) =>
    trustedKeys.some((key) => key.toLowerCase() === signer.toLowerCase()),
  );
  if (trustedSigner !== undefined) {
    return {
      status: 'verified',
      manifest: manifestResult.manifest,
      publicKey: trustedSigner,
      signers,
      message: 'Verified: signed by Keep Thy Heart.',
    };
  }
  return {
    status: 'untrusted',
    manifest: manifestResult.manifest,
    signers,
    publicKey: signers[0],
    message: `Signed, but not by a key this app trusts (${fingerprint(signers[0])}).`,
  };
}
