/**
 * Recoverable-mode escrow, server side (task 0235 D6, section 14). The escrow P-256 key pair is derived from the
 * master secret's escrow seed:
 *   d = HKDF-SHA256(escrowSeed, salt empty, info "kth-escrow-scalar-v1" || u8 counter), read as a big-endian integer;
 *   counter++ while d = 0 or d >= n.
 * The pair is built with node:crypto (createECDH prime256v1); core's `openEscrowWrap` does the rest through an
 * `ecdh` callback. A wrap is stored only after `checkEscrowWrap`: it opens AND the key it yields unlocks the
 * record-id key and every keyset. Derived keys are zeroed after use. Nothing here logs.
 */
import { createECDH, createHash, hkdfSync } from 'node:crypto';
import { Sync } from '@bible/core';
import type { KeysetWire } from '../store/SyncStore';

/** Order of the P-256 group. */
const N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
const SCALAR_INFO = 'kth-escrow-scalar-v1';

export interface EscrowKeys {
  /** What `GET info` advertises. */
  publicKey: Sync.EscrowPublicKey;
  keyId: string;
  pub: Uint8Array;
  recipient: Sync.EscrowRecipient;
}

/** The scalar for a seed (exported for tests of the derivation). */
export function escrowScalar(seed: Uint8Array): Buffer {
  for (let counter = 0; counter < 256; counter++) {
    const d = Buffer.from(hkdfSync('sha256', seed, Buffer.alloc(0), Buffer.concat([Buffer.from(SCALAR_INFO), Buffer.from([counter])]), 32));
    const n = BigInt(`0x${d.toString('hex')}`);
    if (n !== 0n && n < N) return d;
  }
  throw new Error('escrow scalar derivation failed');
}

export function deriveEscrowKeys(seed: Uint8Array): EscrowKeys {
  const d = escrowScalar(seed);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(d);
  d.fill(0);
  const pub = new Uint8Array(ecdh.getPublicKey());
  const keyId = createHash('sha256').update(pub).digest().subarray(0, 8).toString('hex');
  return {
    pub, keyId,
    publicKey: { key: Buffer.from(pub).toString('base64url'), keyId },
    recipient: {
      keyId, pub,
      ecdh: (ephPub: Uint8Array) => new Uint8Array(ecdh.computeSecret(ephPub)),
    },
  };
}

function wipe(...bufs: Array<Uint8Array | undefined>): void {
  for (const b of bufs) b?.fill(0);
}

/** The account key inside a wrap, or null when it does not open (wrong keyId, tag failure, malformed). */
export async function openEscrow(esc: EscrowKeys, wrap: string, accountId: string): Promise<Uint8Array | null> {
  try {
    return await Sync.openEscrowWrap(wrap, accountId, esc.recipient);
  } catch {
    return null;
  }
}

/**
 * True only when the wrap has the current keyId, opens, and the key unwraps the given record-id key and EVERY
 * keyset at the stated current epoch (core's `unlockWithAccountKey` checks all of that, including the epoch floor).
 */
export async function checkEscrowWrap(esc: EscrowKeys, wrap: string, accountId: string, wrappedIdk: string,
  keysets: readonly KeysetWire[], currentEpoch: number): Promise<boolean> {
  if (Sync.escrowWrapKeyId(wrap) !== esc.keyId) return false;
  const ak = await openEscrow(esc, wrap, accountId);
  if (!ak) return false;
  try {
    const u = await Sync.unlockWithAccountKey(accountId, ak, wrappedIdk, keysets.map((k) => ({ ...k })), currentEpoch);
    wipe(u.accountKey, u.recordIdKey, ...u.dataKeys.values());
    return true;
  } catch {
    return false;
  } finally {
    wipe(ak);
  }
}
