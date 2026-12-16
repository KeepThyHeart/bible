import { createHash, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto';
import { describe, expect, it } from 'vitest';
// Parity: the sync (node:crypto) and async (noble) verdicts must agree.
import { verifyPackManifestSignature } from './ModulePackSignature';
import { PACK_MANIFEST_SIGNATURE_DOMAIN } from '@bible/core/Data/Packs/packManifest';
import { verifyPackManifestSignatureAsync } from '@bible/core/Data/Packs/packSignature';

const SPKI = Buffer.from('302a300506032b6570032100', 'hex');
// Core's injected Ed25519 backed by node:crypto here (the noble binding is exercised in core's own test).
const ed = {
  verify: async (s: Uint8Array, m: Uint8Array, p: Uint8Array) =>
    verify(null, m, createPublicKey({ key: Buffer.concat([SPKI, p]), format: 'der', type: 'spki' }), s),
};
const sha256 = async (b: Uint8Array) => new Uint8Array(createHash('sha256').update(b).digest());

function newKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const hex = (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-32).toString('hex');
  return { hex, privateKey };
}
function sigEntry(k: { hex: string; privateKey: KeyObject }, digest: Buffer) {
  return { publicKey: k.hex, signature: sign(null, digest, k.privateKey).toString('hex'), algorithm: 'ed25519-sha256' };
}
const packDigest = (m: Buffer) =>
  createHash('sha256').update(Buffer.concat([Buffer.from(PACK_MANIFEST_SIGNATURE_DOMAIN), m])).digest();

const manifest = Buffer.from(JSON.stringify({
  format: 'keepthyheart.biblepack/1', pack_id: 'demo', name: 'Demo', version: '1', languages: ['en'],
  modules: [{ path: 'a.db', sha256: 'a'.repeat(64), size_bytes: 10 }],
}));
const k1 = newKey(), k2 = newKey(), other = newKey();

async function both(m: Buffer | undefined, s: Buffer | undefined, trusted: string[]) {
  const sync = verifyPackManifestSignature(m, s, trusted);
  const asy = await verifyPackManifestSignatureAsync(m, s, trusted, ed, sha256);
  expect(asy.status).toBe(sync.status);
  expect(asy.message).toBe(sync.message);
  expect(asy.publicKey).toBe(sync.publicKey);
  expect(asy.signers).toEqual(sync.signers);
  return sync.status;
}
const sigBuf = (o: unknown) => Buffer.from(JSON.stringify(o));

describe('pack signature parity (desktop sync vs core async)', () => {
  const good = sigEntry(k1, packDigest(manifest));
  it('valid', async () => expect(await both(manifest, sigBuf(good), [k1.hex])).toBe('verified'));
  it('unsigned', async () => expect(await both(manifest, undefined, [k1.hex])).toBe('unsigned'));
  it('untrusted', async () => expect(await both(manifest, sigBuf(good), [other.hex])).toBe('untrusted'));
  it('tampered manifest byte', async () => {
    const t = Buffer.from(manifest); t[t.length - 5] ^= 1;
    expect(['invalid']).toContain(await both(t, sigBuf(good), [k1.hex]));
    const t2 = Buffer.from(manifest.toString().replace('"Demo"', '"Demx"'));
    expect(await both(t2, sigBuf(good), [k1.hex])).toBe('invalid');
  });
  it('tampered signature', async () => {
    const bad = { ...good, signature: (good.signature[0] === '0' ? '1' : '0') + good.signature.slice(1) };
    expect(await both(manifest, sigBuf(bad), [k1.hex])).toBe('invalid');
  });
  it('sig without manifest', async () => expect(await both(undefined, sigBuf(good), [k1.hex])).toBe('invalid'));
  it('catalog signature replayed as pack signature', async () => {
    const catalogSig = sigEntry(k1, createHash('sha256').update(manifest).digest());
    expect(await both(manifest, sigBuf(catalogSig), [k1.hex])).toBe('invalid');
  });
  it('rotation (signatures[])', async () => {
    const d = packDigest(manifest);
    const doc = { ...sigEntry(other, d), signatures: [sigEntry(k2, d)] };
    expect(await both(manifest, sigBuf(doc), [k2.hex])).toBe('verified');
    const oneBad = { ...sigEntry(k1, d), signatures: [sigEntry(k2, packDigest(Buffer.from('x')))] };
    expect(await both(manifest, sigBuf(oneBad), [k1.hex, k2.hex])).toBe('invalid');
  });
  it('malformed inputs', async () => {
    expect(await both(Buffer.from('{nope'), sigBuf(good), [k1.hex])).toBe('invalid');
    expect(await both(manifest, Buffer.from('nope'), [k1.hex])).toBe('invalid');
    expect(await both(manifest, sigBuf({ foo: 1 }), [k1.hex])).toBe('invalid');
  });
});
