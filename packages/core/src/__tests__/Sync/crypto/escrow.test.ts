/** 0235 D4/D6/D9: escrow wrap (ECIES P-256), sealed profile, unlock with a raw account key. */
import nodeCrypto from 'crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { AuthError, b64urlDecode, b64urlEncode } from '../../../Crypto';
import {
  ESCROW_WRAP_LEN, escrowKeyId, escrowWrapKeyId, makeEscrowWrap, openEscrowWrap, openProfile, parseEscrowPublicKey,
  sealProfile, type EscrowRecipient,
} from '../../../Sync/crypto/escrow';
import { createAccountMaterial, rotateAccountKey, unlockWithAccountKey } from '../../../Sync/crypto/keys';
import { FLOOR, PASSWORD, recordingKdf } from './fixtures';

let acct: Awaited<ReturnType<typeof createAccountMaterial>>;

function recipient(): { pub: { key: string; keyId: string }; r: EscrowRecipient } {
  const ecdh = nodeCrypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const pub = new Uint8Array(ecdh.getPublicKey());
  const keyId = nodeCrypto.createHash('sha256').update(pub).digest('hex').slice(0, 16);
  return {
    pub: { key: b64urlEncode(pub), keyId },
    r: { keyId, pub, ecdh: (eph) => new Uint8Array(ecdh.computeSecret(eph)) },
  };
}

beforeAll(async () => {
  acct = await createAccountMaterial({ password: PASSWORD, kdfCost: FLOOR, kdf: recordingKdf().kdf });
}, 60000);

describe('escrow wrap', () => {
  it('round-trips the account key and is exactly 134 bytes with the keyId inside', async () => {
    const { pub, r } = recipient();
    const wrap = await makeEscrowWrap(acct.unlocked, pub);
    expect(b64urlDecode(wrap).length).toBe(ESCROW_WRAP_LEN);
    expect(escrowWrapKeyId(wrap)).toBe(pub.keyId);
    const ak = await openEscrowWrap(wrap, acct.accountId, r);
    expect(Array.from(ak)).toEqual(Array.from(acct.unlocked.accountKey));
  });

  it('keyId is the first 8 bytes of SHA-256(pub), and a mismatching advertised keyId is refused', async () => {
    const { pub } = recipient();
    expect(await escrowKeyId(b64urlDecode(pub.key))).toBe(pub.keyId);
    expect(await parseEscrowPublicKey({ key: pub.key, keyId: '0'.repeat(16) })).toBeNull();
    await expect(makeEscrowWrap(acct.unlocked, { key: pub.key, keyId: '0'.repeat(16) })).rejects.toThrow(RangeError);
  });

  it('refuses another recipient, another account id, a flipped byte and a wrong length', async () => {
    const a = recipient();
    const b = recipient();
    const wrap = await makeEscrowWrap(acct.unlocked, a.pub);
    await expect(openEscrowWrap(wrap, acct.accountId, b.r)).rejects.toBeInstanceOf(AuthError);
    // Same key pair, but a recipient claiming the right keyId with another pub: the HKDF binds the recipient pub.
    await expect(openEscrowWrap(wrap, acct.accountId, { ...a.r, pub: b.r.pub })).rejects.toBeInstanceOf(AuthError);
    await expect(openEscrowWrap(wrap, 'f'.repeat(32), a.r)).rejects.toBeInstanceOf(AuthError);
    const raw = b64urlDecode(wrap);
    for (const i of [0, 3, 20, 80, 100, 133]) {
      const bad = raw.slice();
      bad[i] ^= 1;
      await expect(openEscrowWrap(b64urlEncode(bad), acct.accountId, a.r)).rejects.toBeInstanceOf(AuthError);
    }
    await expect(openEscrowWrap(b64urlEncode(raw.subarray(0, 133)), acct.accountId, a.r)).rejects.toBeInstanceOf(AuthError);
    expect(escrowWrapKeyId(b64urlEncode(raw.subarray(0, 133)))).toBeNull();
  });

  it('two wraps of the same key differ (fresh ephemeral key and nonce)', async () => {
    const { pub } = recipient();
    expect(await makeEscrowWrap(acct.unlocked, pub)).not.toBe(await makeEscrowWrap(acct.unlocked, pub));
  });
});

describe('unlockWithAccountKey', () => {
  it('unlocks with the escrow-recovered key, and refuses a key from another account or a rolled-back epoch', async () => {
    const m = acct.material;
    const u = await unlockWithAccountKey(acct.accountId, acct.unlocked.accountKey, m.wrappedRecordIdKey, m.keysets, m.currentEpoch);
    expect(Array.from(u.recordIdKey)).toEqual(Array.from(acct.unlocked.recordIdKey));
    expect(u.currentEpoch).toBe(0);
    const other = await createAccountMaterial({ password: PASSWORD, kdfCost: FLOOR, kdf: recordingKdf().kdf });
    await expect(unlockWithAccountKey(acct.accountId, other.unlocked.accountKey, m.wrappedRecordIdKey, m.keysets, 0))
      .rejects.toBeInstanceOf(AuthError);
    const rot = await rotateAccountKey(acct.unlocked, PASSWORD, undefined, { kdfCost: FLOOR, kdf: recordingKdf().kdf });
    await expect(unlockWithAccountKey(acct.accountId, rot.unlocked.accountKey, rot.material.wrappedRecordIdKey,
      rot.material.keysets, 0)).rejects.toBeInstanceOf(AuthError);
    // After a rotation the OLD account key opens nothing of the new material (the old escrow copy is useless).
    await expect(unlockWithAccountKey(acct.accountId, acct.unlocked.accountKey, rot.material.wrappedRecordIdKey,
      rot.material.keysets, rot.material.currentEpoch)).rejects.toBeInstanceOf(AuthError);
  }, 60000);
});

describe('sealed profile', () => {
  it('round-trips, drops unknown and empty fields, and is bound to the account', async () => {
    const sealed = await sealProfile(acct.unlocked, { email: 'Ann@example.org', username: 'ann', emailPending: '' });
    expect(sealed).not.toContain('example');
    expect(await openProfile(acct.unlocked, sealed)).toEqual({ email: 'Ann@example.org', username: 'ann' });
    const other = { ...acct.unlocked, accountId: 'e'.repeat(32) };
    await expect(openProfile(other, sealed)).rejects.toBeInstanceOf(AuthError);
  });
});
