/**
 * Recoverable mode (task 0235 design D6) and the sealed account profile (D4).
 *
 * Escrow wrap (ECIES over P-256, WebCrypto only, so it runs in browsers, Electron and Node):
 *   ephemeral P-256 key pair (eph), recipient = the server's escrow public key (65-byte raw, uncompressed)
 *   shared = ECDH(eph.priv, recipient)                       (32-byte X coordinate)
 *   k      = HKDF-SHA256(shared, salt empty, info = "kth-escrow-v1" || accountId(16) || keyId(8) || ephPub(65) || recipientPub(65))
 *   wrap   = 0x01 || keyId(8) || ephPub(65) || nonce(12) || AES-256-GCM(k, accountKey(32), aad = "kth-escrow-v1" || accountId(16))
 * Exactly ESCROW_WRAP_LEN (134) bytes; wire form b64url.
 *
 * Opening needs the escrow private key, which only the server holds: `openEscrowWrap` takes an `ecdh` callback so the
 * server can do the ECDH step with node:crypto, and the rest stays shared, tested code.
 *
 * Profile: AES-256-GCM under HKDF-SHA256(accountKey, salt empty, info "kth-profile-v1"),
 * aad = "kth-profile-v1" || accountId(16); wire b64url(nonce || ct || tag). The server never opens it.
 *
 * No function here logs, and no error message carries key bytes, an email or a username.
 */
import {
  AuthError, b64urlDecode, b64urlEncode, concatBytes, defaultRandom, hexDecode, hexEncode, hkdfSha256, sha256,
  utf8Decode, utf8Encode,
} from '../../Crypto';
import type { RandomSource } from '../../Crypto';
import { asBufferSource as bs } from '../../Crypto/webcrypto';
import type { AccountId } from '../types';
import { checkKey32, id16, openB64, sealB64, wipe, aad } from './internal';
import { LABELS } from './labels';
import type { UnlockedAccount } from './keys';

export const ESCROW_WRAP_VERSION = 1;
export const ESCROW_PUB_LEN = 65;
export const ESCROW_KEY_ID_LEN = 8;
/** 1 + 8 + 65 + 12 + 32 + 16 */
export const ESCROW_WRAP_LEN = 1 + ESCROW_KEY_ID_LEN + ESCROW_PUB_LEN + 12 + 32 + 16;

/** What `GET info` advertises (`InfoResponse.escrow`). */
export interface EscrowPublicKey {
  /** b64url of the 65-byte uncompressed P-256 public key. */
  key: string;
  /** 16 hex = first 8 bytes of SHA-256(raw public key). */
  keyId: string;
}

const ESCROW_FAILED = 'Escrow wrap is invalid';
const PROFILE_FAILED = 'Profile could not be opened';

function subtle(): typeof globalThis.crypto.subtle {
  return globalThis.crypto.subtle;
}

/** keyId for a raw public key: hex of the first 8 bytes of its SHA-256. */
export async function escrowKeyId(rawPub: Uint8Array): Promise<string> {
  return hexEncode((await sha256(rawPub)).subarray(0, ESCROW_KEY_ID_LEN));
}

/** Parses and checks an advertised escrow key (length, prefix 0x04, keyId matches). Returns null when unusable. */
export async function parseEscrowPublicKey(e: EscrowPublicKey | null | undefined): Promise<{ pub: Uint8Array; keyId: string } | null> {
  if (!e || typeof e.key !== 'string' || typeof e.keyId !== 'string' || !/^[0-9a-f]{16}$/.test(e.keyId)) return null;
  let pub: Uint8Array;
  try {
    pub = b64urlDecode(e.key);
  } catch {
    return null;
  }
  if (pub.length !== ESCROW_PUB_LEN || pub[0] !== 4) return null;
  if ((await escrowKeyId(pub)) !== e.keyId) return null;
  return { pub, keyId: e.keyId };
}

async function escrowKdf(shared: Uint8Array, acct: Uint8Array, keyId: Uint8Array, ephPub: Uint8Array,
  recipientPub: Uint8Array): Promise<Uint8Array> {
  return hkdfSha256(shared, new Uint8Array(0), concatBytes(utf8Encode(LABELS.escrow), acct, keyId, ephPub, recipientPub), 32);
}

/** Builds the escrow wrap of `u.accountKey` for the server's escrow public key. */
export async function makeEscrowWrap(u: UnlockedAccount, escrow: EscrowPublicKey, random?: RandomSource): Promise<string> {
  const rnd = random ?? defaultRandom;
  const parsed = await parseEscrowPublicKey(escrow);
  if (!parsed) throw new RangeError('Escrow key is invalid');
  checkKey32(u.accountKey, 'Account key');
  const acct = id16(u.accountId, 'account id');
  const keyId = hexDecode(parsed.keyId);
  const s = subtle();
  const recipient = await s.importKey('raw', bs(parsed.pub), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const eph = await s.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const ephPub = new Uint8Array(await s.exportKey('raw', eph.publicKey));
  const shared = new Uint8Array(await s.deriveBits({ name: 'ECDH', public: recipient }, eph.privateKey, 256));
  const k = await escrowKdf(shared, acct, keyId, ephPub, parsed.pub);
  try {
    const sealed = await sealB64(k, u.accountKey, aad(LABELS.escrow, acct), rnd);
    const nonceCt = b64urlDecode(sealed);
    const wrap = concatBytes(Uint8Array.of(ESCROW_WRAP_VERSION), keyId, ephPub, nonceCt);
    if (wrap.length !== ESCROW_WRAP_LEN) throw new Error('Escrow wrap has the wrong length');
    return b64urlEncode(wrap);
  } finally {
    wipe(shared, k);
  }
}

/** The keyId inside a wrap (hex), or null when the wrap is malformed. */
export function escrowWrapKeyId(wrapB64: string): string | null {
  let raw: Uint8Array;
  try {
    raw = b64urlDecode(String(wrapB64));
  } catch {
    return null;
  }
  if (raw.length !== ESCROW_WRAP_LEN || raw[0] !== ESCROW_WRAP_VERSION) return null;
  return hexEncode(raw.subarray(1, 1 + ESCROW_KEY_ID_LEN));
}

export interface EscrowRecipient {
  keyId: string;
  /** Raw 65-byte public key of the escrow key pair. */
  pub: Uint8Array;
  /** ECDH(escrow private key, ephPub) -> 32-byte X coordinate. Throws on an invalid point. */
  ecdh(ephPub: Uint8Array): Promise<Uint8Array> | Uint8Array;
}

/** Opens a wrap with the escrow private key (server). Any malformed input, wrong keyId or tag failure is an AuthError. */
export async function openEscrowWrap(wrapB64: string, accountId: AccountId, r: EscrowRecipient): Promise<Uint8Array> {
  const acct = id16(accountId, 'account id');
  let raw: Uint8Array;
  try {
    raw = b64urlDecode(String(wrapB64));
  } catch {
    throw new AuthError(ESCROW_FAILED);
  }
  if (raw.length !== ESCROW_WRAP_LEN || raw[0] !== ESCROW_WRAP_VERSION) throw new AuthError(ESCROW_FAILED);
  const keyId = raw.subarray(1, 1 + ESCROW_KEY_ID_LEN);
  if (hexEncode(keyId) !== r.keyId) throw new AuthError(ESCROW_FAILED);
  const ephPub = raw.slice(1 + ESCROW_KEY_ID_LEN, 1 + ESCROW_KEY_ID_LEN + ESCROW_PUB_LEN);
  if (ephPub[0] !== 4) throw new AuthError(ESCROW_FAILED);
  let shared: Uint8Array;
  try {
    shared = await r.ecdh(ephPub);
  } catch {
    throw new AuthError(ESCROW_FAILED);
  }
  const k = await escrowKdf(shared, acct, keyId, ephPub, r.pub);
  try {
    const nonceCt = raw.subarray(1 + ESCROW_KEY_ID_LEN + ESCROW_PUB_LEN);
    const ak = await openB64(k, b64urlEncode(nonceCt), aad(LABELS.escrow, acct), ESCROW_FAILED);
    if (ak.length !== 32) {
      wipe(ak);
      throw new AuthError(ESCROW_FAILED);
    }
    return ak;
  } finally {
    wipe(shared, k);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Sealed profile (D4)

export interface AccountProfile {
  email?: string;
  /** An address being added or changed, not yet verified. */
  emailPending?: string;
  /** `AccountResponse.emailRev` when `emailPending` was requested; promoted once the server's emailRev is higher. */
  pendingRev?: number;
  username?: string;
}

async function profileKey(accountKey: Uint8Array): Promise<Uint8Array> {
  return hkdfSha256(accountKey, new Uint8Array(0), LABELS.profile, 32);
}

function cleanProfile(p: AccountProfile): AccountProfile {
  const out: AccountProfile = {};
  if (typeof p.email === 'string' && p.email !== '') out.email = p.email;
  if (typeof p.emailPending === 'string' && p.emailPending !== '') out.emailPending = p.emailPending;
  if (typeof p.pendingRev === 'number' && Number.isSafeInteger(p.pendingRev) && p.pendingRev >= 0) out.pendingRev = p.pendingRev;
  if (typeof p.username === 'string' && p.username !== '') out.username = p.username;
  return out;
}

export async function sealProfile(u: UnlockedAccount, profile: AccountProfile, random?: RandomSource): Promise<string> {
  const acct = id16(u.accountId, 'account id');
  const k = await profileKey(u.accountKey);
  try {
    return await sealB64(k, utf8Encode(JSON.stringify(cleanProfile(profile))), aad(LABELS.profile, acct), random ?? defaultRandom);
  } finally {
    wipe(k);
  }
}

export async function openProfile(u: UnlockedAccount, sealed: string): Promise<AccountProfile> {
  const acct = id16(u.accountId, 'account id');
  const k = await profileKey(u.accountKey);
  let pt: Uint8Array;
  try {
    pt = await openB64(k, sealed, aad(LABELS.profile, acct), PROFILE_FAILED);
  } finally {
    wipe(k);
  }
  let v: unknown;
  try {
    v = JSON.parse(utf8Decode(pt));
  } catch {
    throw new AuthError(PROFILE_FAILED);
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new AuthError(PROFILE_FAILED);
  return cleanProfile(v as AccountProfile);
}
