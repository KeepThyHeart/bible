/**
 * Server-side keys (task 0235 D2, D18-D21, D23). One 32-byte master secret yields, by HKDF-SHA256 (salt empty),
 * purpose-separated subkeys:
 *   kth-srv-lookup-v1   keyed hashes of emails and usernames (D2)
 *   kth-srv-auth-v1     verifier MAC of authKey / recoveryAuthKey (D19, section 14 C7)
 *   kth-srv-seal-v1     outer seal of every stored wrap (D20)
 *   kth-srv-escrow-v1   seed of the escrow key pair (D6)
 *   kth-srv-prelogin-v1 fake prelogin salts
 * The identity subkeys (lookup, auth, prelogin) may be given explicitly instead (D23: they never rotate; after a
 * master-key rotation the operator's key file carries the old master's derived identity subkeys).
 *
 * Nothing here logs, and no error message carries key material, an address or a username.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

export const MASTER_KEY_BYTES = 32;

export const INFO = {
  lookup: 'kth-srv-lookup-v1',
  auth: 'kth-srv-auth-v1',
  seal: 'kth-srv-seal-v1',
  escrow: 'kth-srv-escrow-v1',
  prelogin: 'kth-srv-prelogin-v1',
} as const;

const SEAL_PREFIX = 's1';
const NONCE = 12;
const TAG = 16;

/** The three subkeys that identify rows and verify logins; they stay fixed across master-key rotations. */
export interface IdentityKeys { lookup: Uint8Array; auth: Uint8Array; prelogin: Uint8Array }

export type SealField = 'wrapped_ak_password' | 'wrapped_ak_recovery' | 'wrapped_idk' | 'keyset' | 'escrow_wrap';

export class MasterKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MasterKeyError';
  }
}

export interface KeyRing {
  /** First 8 bytes (hex) of SHA-256 of the seal key: written into every sealed value and `account.key_id`. */
  readonly keyId: string;
  /** Subkey for fake prelogin salts. */
  readonly preloginKey: Uint8Array;
  /** The escrow seed (feeds auth/escrow.ts). */
  readonly escrowSeed: Uint8Array;
  /** HMAC-SHA256(lookupKey, "kth-lookup-v1" 0x00 kind 0x00 normalised). */
  lookup(kind: 'email' | 'user', normalised: string): Uint8Array;
  /** HMAC-SHA256(authMacKey, slot 0x00 accountId 0x00 key); `key` is the raw 32-byte client key. */
  verifier(slot: 'auth' | 'recovery', accountId: string, key: Uint8Array): Uint8Array;
  /** Outer seal of a wire string (D20). `epoch` only for keysets. */
  seal(plain: string, field: SealField, accountId: string, epoch?: number): string;
  /** Throws MasterKeyError when the value was sealed under another key or is damaged. */
  unseal(sealed: string, field: SealField, accountId: string, epoch?: number): string;
  /** keyId inside a sealed value, or null when malformed. */
  sealedKeyId(sealed: string): string | null;
  /** The identity subkeys in use (for the key file written by a rotation). */
  identity(): IdentityKeys;
}

function hkdf(master: Uint8Array, info: string): Uint8Array {
  return new Uint8Array(hkdfSync('sha256', master, Buffer.alloc(0), Buffer.from(info, 'utf8'), 32));
}

/** The identity subkeys a master derives (D23: copied into the key file before the master is replaced). */
export function deriveIdentityKeys(master: Uint8Array): IdentityKeys {
  checkMaster(master);
  return { lookup: hkdf(master, INFO.lookup), auth: hkdf(master, INFO.auth), prelogin: hkdf(master, INFO.prelogin) };
}

function checkMaster(master: unknown): asserts master is Uint8Array {
  if (!(master instanceof Uint8Array) || master.length !== MASTER_KEY_BYTES) {
    throw new MasterKeyError(`masterKey must be exactly ${MASTER_KEY_BYTES} bytes`);
  }
}

function check32(k: unknown, what: string): Uint8Array {
  if (!(k instanceof Uint8Array) || k.length !== 32) throw new MasterKeyError(`identityKeys.${what} must be 32 bytes`);
  return k;
}

const hmac = (key: Uint8Array, ...parts: Array<string | Uint8Array>): Uint8Array => {
  const h = createHmac('sha256', key);
  for (const p of parts) h.update(p);
  return new Uint8Array(h.digest());
};

export function createKeyRing(o: { masterKey: Uint8Array; identityKeys?: IdentityKeys }): KeyRing {
  checkMaster(o.masterKey);
  const derived = deriveIdentityKeys(o.masterKey);
  const id: IdentityKeys = o.identityKeys
    ? { lookup: check32(o.identityKeys.lookup, 'lookup'), auth: check32(o.identityKeys.auth, 'auth'),
        prelogin: check32(o.identityKeys.prelogin, 'prelogin') }
    : derived;
  const sealKey = hkdf(o.masterKey, INFO.seal);
  const escrowSeed = hkdf(o.masterKey, INFO.escrow);
  const keyId = createHash('sha256').update(sealKey).digest().subarray(0, 8).toString('hex');

  const aad = (accountId: string, field: SealField, epoch?: number): Buffer =>
    Buffer.concat([Buffer.from(INFO.seal), Buffer.from(accountId), Buffer.from([0]), Buffer.from(field), Buffer.from([0]),
      Buffer.from(epoch === undefined ? '' : String(epoch))]);

  return {
    keyId,
    preloginKey: id.prelogin,
    escrowSeed,
    identity: () => ({ lookup: id.lookup.slice(), auth: id.auth.slice(), prelogin: id.prelogin.slice() }),
    lookup: (kind, normalised) => hmac(id.lookup, 'kth-lookup-v1', '\0', kind, '\0', normalised),
    verifier: (slot, accountId, key) => hmac(id.auth, slot, '\0', accountId, '\0', key),
    seal(plain, field, accountId, epoch) {
      const nonce = randomBytes(NONCE);
      const c = createCipheriv('aes-256-gcm', sealKey, nonce);
      c.setAAD(aad(accountId, field, epoch));
      const ct = Buffer.concat([c.update(Buffer.from(plain, 'utf8')), c.final()]);
      return `${SEAL_PREFIX}.${keyId}.${Buffer.concat([nonce, ct, c.getAuthTag()]).toString('base64url')}`;
    },
    unseal(sealed, field, accountId, epoch) {
      const parts = typeof sealed === 'string' ? sealed.split('.') : [];
      if (parts.length !== 3 || parts[0] !== SEAL_PREFIX) throw new MasterKeyError('Stored value is not sealed');
      if (parts[1] !== keyId) throw new MasterKeyError('Stored value was sealed under another master key');
      const raw = Buffer.from(parts[2], 'base64url');
      if (raw.length < NONCE + TAG) throw new MasterKeyError('Stored value is damaged');
      try {
        const d = createDecipheriv('aes-256-gcm', sealKey, raw.subarray(0, NONCE));
        d.setAAD(aad(accountId, field, epoch));
        d.setAuthTag(raw.subarray(raw.length - TAG));
        return Buffer.concat([d.update(raw.subarray(NONCE, raw.length - TAG)), d.final()]).toString('utf8');
      } catch {
        throw new MasterKeyError('Stored value is damaged');
      }
    },
    sealedKeyId(sealed) {
      const parts = typeof sealed === 'string' ? sealed.split('.') : [];
      return parts.length === 3 && parts[0] === SEAL_PREFIX && /^[0-9a-f]{16}$/.test(parts[1]) ? parts[1] : null;
    },
  };
}

/** Constant-time comparison of two MACs (different lengths never match). */
export function macEquals(a: Uint8Array, b: Uint8Array): boolean {
  const ok = a.length === b.length;
  const x = ok ? a : new Uint8Array(32);
  const y = ok ? b : new Uint8Array(32);
  return timingSafeEqual(x, y) && ok;
}
