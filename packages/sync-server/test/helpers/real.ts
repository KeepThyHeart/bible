/**
 * Accounts with REAL key material (core crypto, a fast stand-in for Argon2id) for the 0235 route tests: the server
 * checks escrow wraps by opening them and unlocking the material, so random bytes will not do.
 */
import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { expect } from 'vitest';
import { Sync } from '@bible/core';
import { PREFIX, newDevice, type TestServer } from './server';
import { tokenIn, type Mailbox } from './flows';

export const FAST_COST = { m: 19456, t: 2, p: 1 };
/** Not Argon2id: the server never sees the password or the KDF, so tests use a fast deterministic stand-in. */
export const fastKdf = async (password: string, p: { salt: Uint8Array }): Promise<Uint8Array> =>
  new Uint8Array(createHash('sha256').update(password).update(p.salt).digest());

export const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 30));

export type Server = TestServer & { mail: Mailbox };

export interface Real {
  accountId: string;
  login: string;
  email?: string;
  username?: string;
  password: string;
  unlocked: Sync.UnlockedAccount;
  material: Sync.AccountKeyMaterial;
  recoveryCode: string;
  device: Sync.DeviceWire;
  token: string;
  auth: { Authorization: string };
  profileSealed?: string;
}

export async function escrowOf(t: TestServer): Promise<Sync.EscrowPublicKey | null> {
  return (await request(t.app).get(`${PREFIX}/info`)).body.escrow;
}

export async function authKeyFor(password: string, kdf: Sync.KdfParamsJson): Promise<string> {
  const { Crypto } = await import('@bible/core');
  const keys = await Sync.derivePasswordKeys(password, Crypto.kdfParamsFromJson(kdf), fastKdf as never);
  return Buffer.from(keys.authKey).toString('base64url');
}

export interface MakeOpts { email?: string; username?: string; password?: string; recoverable?: boolean; verify?: boolean; escrow?: Sync.EscrowPublicKey | null }

/** Builds real material and signs up over HTTP (bearer token). Verifies the email unless `verify: false`. */
export async function realAccount(t: Server, o: MakeOpts = {}): Promise<Real> {
  const email = o.email ?? (o.username ? undefined : `user${randomBytes(4).toString('hex')}@example.com`);
  const password = o.password ?? 'violet-Lantern-quietly-7291';
  const made = await Sync.createAccountMaterial({ password, kdfCost: FAST_COST, kdf: fastKdf as never });
  const escrow = o.escrow === undefined ? await escrowOf(t) : o.escrow;
  const wrap = o.recoverable !== false && email && escrow ? await Sync.makeEscrowWrap(made.unlocked, escrow) : undefined;
  const material: Sync.AccountKeyMaterial = { ...made.material, ...(wrap ? { escrowWrap: wrap } : {}) };
  const device = newDevice();
  const profileSealed = await Sync.sealProfile(made.unlocked, { email, username: o.username });
  const res = await request(t.app).post(`${PREFIX}/signup`).send({
    ...(email ? { email } : {}), ...(o.username ? { username: o.username } : {}), accountId: made.accountId, material, device,
    consent: { terms: true, ageConfirmed: true }, wantToken: true, profileSealed,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  if (email && o.verify !== false) {
    await tick();
    const m = t.mail.sent.filter((x) => x.to === email.toLowerCase() && /Confirm/.test(x.subject)).pop()!;
    expect((await request(t.app).post(`${PREFIX}/verify-email`).send({ token: tokenIn(m) })).status).toBe(204);
  }
  return {
    accountId: made.accountId, login: o.username ?? email!, email, username: o.username, password, unlocked: made.unlocked,
    material, recoveryCode: made.recoveryCode, device, token: res.body.token, auth: { Authorization: `Bearer ${res.body.token}` },
    profileSealed,
  };
}

export const key = (a: Real): string => a.material.authKey;
