/**
 * Master-key rotation (0235 D23, section 14 C). Run offline against the sync database (the server stopped):
 * re-seals every stored wrap under the new master's seal key and re-wraps every escrow wrap to the new escrow
 * public key. The IDENTITY subkeys (lookup, auth MAC, prelogin) do not rotate: the result carries the old
 * master's derived identity subkeys, which the operator writes into the key file next to the new master
 * (`identityKeys`), and the old master is then discarded.
 *
 * `compromise: true` (the old master leaked, together with a copy of the database) also flags every account
 * `rotate_recommended`: an old master plus an old database copy opened the escrow and the outer seals, so the
 * account keys themselves must change; the client prompts for a key rotation.
 *
 * Nothing here logs or returns an address, a username or an account key.
 */
import { Sync } from '@bible/core';
import { openEscrow, deriveEscrowKeys } from './auth/escrow';
import { createKeyRing, deriveIdentityKeys, type IdentityKeys, type KeyRing } from './auth/serverKeys';
import type { SqliteSyncStore } from './store/SqliteSyncStore';

export interface RotateMasterKeyResult {
  /** The ring for the new master (identity subkeys fixed): build the server with `masterKey` + `identityKeys`. */
  ring: KeyRing;
  /** The identity subkeys the new key file must carry (base64) next to the new master. */
  identityKeys: { lookup: string; auth: string; prelogin: string };
  identity: IdentityKeys;
  accounts: number;
  /** Escrow wraps re-wrapped to the new escrow key. */
  escrowRewrapped: number;
  /** Escrow wraps that could not be opened (stale or damaged) and were only re-sealed. */
  escrowKept: number;
}

const b64 = (b: Uint8Array): string => Buffer.from(b).toString('base64');

/**
 * `store` must have been created with `oldRing` (it unseals with it). After the call the store seals with the new
 * ring; create the real server afterwards with the new master and `identityKeys`.
 */
export async function rotateMasterKey(store: SqliteSyncStore, oldRing: KeyRing, newMaster: Uint8Array,
  opts: { compromise?: boolean; recoverable?: boolean } = {}): Promise<RotateMasterKeyResult> {
  const identity = oldRing.identity();
  const newRing = createKeyRing({ masterKey: newMaster, identityKeys: identity });
  const oldEscrow = deriveEscrowKeys(oldRing.escrowSeed);
  const newEscrow = deriveEscrowKeys(newRing.escrowSeed);
  const replace = new Map<string, { wrap: string; keyId: string }>();
  let kept = 0;
  if (opts.recoverable !== false) {
    for (const w of store.escrowWraps()) {
      const ak = w.keyId === oldEscrow.keyId ? await openEscrow(oldEscrow, w.wrap, w.id) : null;
      if (!ak) { kept++; continue; }
      try {
        const u: Sync.UnlockedAccount = { accountId: w.id, accountKey: ak, recordIdKey: new Uint8Array(32), dataKeys: new Map(), currentEpoch: 0 };
        replace.set(w.id, { wrap: await Sync.makeEscrowWrap(u, newEscrow.publicKey), keyId: newEscrow.keyId });
      } finally {
        ak.fill(0);
      }
    }
  }
  const accounts = store.reseal(newRing, replace, { compromise: opts.compromise === true });
  return {
    ring: newRing,
    identityKeys: { lookup: b64(identity.lookup), auth: b64(identity.auth), prelogin: b64(identity.prelogin) },
    identity, accounts, escrowRewrapped: replace.size, escrowKept: kept,
  };
}

export { deriveIdentityKeys };
