/**
 * Credential checks (0235 D19, section 14 C7). The server stores only a keyed MAC of the client's authKey or
 * recoveryAuthKey, bound to the slot and the account id; without the master key nothing can be tested against it.
 * Every check does the same work for a missing account, a malformed key and a wrong key.
 */
import type { KeyRing } from './serverKeys';
import { macEquals } from './serverKeys';
import { b64urlToBytes } from './tokens';

const DUMMY_ACCOUNT = '00000000000000000000000000000000';
const DUMMY_MAC = new Uint8Array(32);

/** The verifier to store for a key that `validate.key32` already accepted. */
export function verifierFor(ring: KeyRing, slot: 'auth' | 'recovery', accountId: string, keyB64: string): Uint8Array {
  return ring.verifier(slot, accountId, b64urlToBytes(keyB64)!);
}

/** Checks a presented b64url 32-byte key against a stored verifier; `accountId`/`stored` undefined = no such account. */
export function checkKey(ring: KeyRing, slot: 'auth' | 'recovery', accountId: string | undefined, presented: unknown,
  stored: Uint8Array | undefined): boolean {
  const raw = b64urlToBytes(presented);
  const wellFormed = raw !== undefined && raw.length === 32;
  const mac = ring.verifier(slot, accountId ?? DUMMY_ACCOUNT, wellFormed ? raw : new Uint8Array(32));
  const match = macEquals(mac, stored ?? DUMMY_MAC);
  return match && wellFormed && stored !== undefined && accountId !== undefined;
}
