import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { verifyAsync } from '@noble/ed25519';
import { describe, expect, it } from 'vitest';
import { PACK_MANIFEST_SIGNATURE_DOMAIN } from './packManifest';
import { verifyPackManifestSignatureAsync } from './packSignature';

const ed = { verify: (s: Uint8Array, m: Uint8Array, p: Uint8Array) => verifyAsync(s, m, p) };
const sha256 = async (b: Uint8Array) => new Uint8Array(createHash('sha256').update(b).digest());
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pub = (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-32).toString('hex');
const manifest = new TextEncoder().encode(JSON.stringify({
  format: 'keepthyheart.biblepack/1', pack_id: 'demo', name: 'Demo', version: '1', languages: ['en'],
  modules: [{ path: 'a.db', sha256: 'a'.repeat(64), size_bytes: 10 }],
}));
const digest = (m: Uint8Array) =>
  createHash('sha256').update(Buffer.concat([Buffer.from(PACK_MANIFEST_SIGNATURE_DOMAIN), m])).digest();
const sig = (m: Uint8Array) =>
  new TextEncoder().encode(JSON.stringify({
    publicKey: pub, signature: sign(null, digest(m), privateKey).toString('hex'), algorithm: 'ed25519-sha256',
  }));
const run = (m: Uint8Array | undefined, s: Uint8Array | undefined, keys: string[]) =>
  verifyPackManifestSignatureAsync(m, s, keys, ed, sha256);

describe('verifyPackManifestSignatureAsync with @noble/ed25519', () => {
  it('verifies, and reports untrusted / unsigned / invalid', async () => {
    expect((await run(manifest, sig(manifest), [pub])).status).toBe('verified');
    expect((await run(manifest, sig(manifest), ['0'.repeat(64)])).status).toBe('untrusted');
    expect((await run(manifest, undefined, [pub])).status).toBe('unsigned');
    expect((await run(undefined, sig(manifest), [pub])).status).toBe('invalid');
  });
  it('refuses a flipped manifest byte', async () => {
    const t = new Uint8Array(manifest); t[20] ^= 1;
    expect((await run(t, sig(manifest), [pub])).status).toBe('invalid');
  });
});
