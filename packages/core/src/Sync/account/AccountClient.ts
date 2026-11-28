/**
 * Account client (contracts 0063 §9): sign-up, sign-in, recovery, password and key changes, sign-out.
 *
 * Only wrapped keys and auth keys ever go to the server: the password, the KEK, the account key, the record-id key
 * and the data keys stay in this process (and in the ISecretStore as `sync.unlocked`). Nothing here logs, and no
 * error message carries a key, password, recovery code or token. Crypto failures surface as `AccountError` with a
 * fixed message; the raw crypto error is never attached.
 *
 * Secret storage: `sync.unlocked` holds `serializeUnlocked(u)`; `sync.token` holds the desktop bearer token as UTF-8
 * (only when `wantToken`; web uses the HttpOnly cookie). Both are written to whatever store the host passed: a
 * `'memory'` store (web "remember this device" off) simply does not survive a reload, and the next start is 'locked'.
 * Hosts using bearer auth read the token with `loadSyncToken(secrets)` in their `HttpClientOptions.auth.token`.
 *
 * Browser-safe: no Node imports, nothing runs at module load.
 */
import {
  AuthError, KdfParamsError, b64urlDecode, b64urlEncode, defaultRandom, kdfParamsFromJson, utf8Decode, utf8Encode,
  validateKdfParams,
} from '../../Crypto';
import type { KdfParams, KdfParamsJson, RandomSource } from '../../Crypto';
import type { DeviceId } from '../types';
import {
  createAccountMaterial, derivePasswordKeys, maxEpoch, newRecoveryWrap, parseRecoveryCode, recoveryAuthKeyFor,
  rewrapForNewPassword, rotateAccountKey, sealDeviceName, unlockWithAccountKey, unlockWithPassword,
  unlockWithRecoveryCode,
} from '../crypto/keys';
import type { UnlockedAccount } from '../crypto/keys';
import { makeEscrowWrap, openProfile, parseEscrowPublicKey, sealProfile } from '../crypto/escrow';
import type { AccountProfile } from '../crypto/escrow';
import { loginKind, normaliseUsername } from '../api';
import type { AccountResponse, DeviceWire, ResetConfirmRequest, SessionResponse, SignupRequest } from '../api';
import type { SyncApiClient } from '../engine/SyncApiClient';
import { deserializeUnlocked, serializeUnlocked } from '../engine/ISecretStore';
import type { ISecretStore } from '../engine/ISecretStore';
import { SyncHttpError } from '../engine/ISyncTransport';
import type { SyncStatusStore } from '../engine/SyncStatus';
import { identityUserInputs, passwordStrength } from '../password';

type KdfFn = (password: string, params: KdfParams) => Promise<Uint8Array>;

export interface AccountClientDeps {
  api: SyncApiClient; secrets: ISecretStore; status: SyncStatusStore;
  kdf?: (password: string, params: KdfParams) => Promise<Uint8Array>;   // desktop worker
  deviceId: DeviceId; deviceName: () => string; random?: RandomSource;
  /** Minimum password strength 0-4 (default 3) via the lazy estimator in Sync/password.ts. */
  minStrength?: number;
  /**
   * Addition to the contract. Ask the server for a bearer token in the session response (desktop) instead of the
   * cookie (web). The token is stored as `sync.token`. Default false.
   */
  wantToken?: boolean;
  /** Addition to the contract. Argon2id cost for new password slots (default DEFAULT_KDF); tests use the floor. */
  kdfCost?: Partial<Pick<KdfParams, 'm' | 't' | 'p'>>;
  /**
   * Addition to the contract. Called (awaited) whenever a new UnlockedAccount is in effect: after sign-up, sign-in,
   * recovery, resume, start-over and key rotation. Hosts (re)start the SyncEngine here, and should check
   * `needsReencrypt` (see AccountClient) to run a full re-encryption after a key rotation. A new account id or
   * record-id key (start-over, or another device's start-over) needs nothing from the host: the engine detects it on
   * its first run (sync_state fingerprint) and re-uploads everything. Errors thrown here propagate to the caller.
   */
  onUnlocked?: (u: UnlockedAccount) => Promise<void> | void;
  /** Addition to the contract. Called (awaited) after sign-out and account deletion. Hosts stop the SyncEngine. */
  onSignedOut?: () => Promise<void> | void;
  /**
   * Addition to the contract. Called (awaited) after `onSignedOut` when local synced data must be wiped:
   * `signOut({ wipeLocal: true })` and `deleteAccount`. Hosts delete the user DB / OPFS / IndexedDB data.
   */
  onWipe?: () => Promise<void>;
  /**
   * 0235 D7. Called (awaited) before the account key changes (`setMode('private')`, `rotateKeys`): the host stops the
   * SyncEngine and waits for any running run, so no old-epoch push is in flight. If the key change then fails, the
   * client calls `onUnlocked` with the unchanged account so the host can restart the engine.
   */
  beforeKeyChange?: () => Promise<void>;
}

/** Options of the object form of `signUp` (0235 D1, D6, section 13). */
export interface SignUpOptions {
  /** At least one of `email` / `username`. */
  email?: string; username?: string; password: string; consent: SignupRequest['consent'];
  /** "Only I can unlock": no escrow wrap. Forced when there is no email or the server offers no escrow. */
  private?: boolean;
  /** The sign-up checkbox "Sync my writing" (default false). The engine owns the setting record; see the result. */
  syncWriting?: boolean;
}

export class WeakPasswordError extends Error {
  constructor(readonly score: number, readonly feedback: string[]) {
    super('Password is too weak');
    this.name = 'WeakPasswordError';
  }
}

/**
 * Typed failure of an account flow (addition to the contract). Messages are fixed strings: never the password,
 * a key, a code, a token or the underlying crypto error.
 * - `invalid_credentials`: the server refused the email/password (or recovery code, or current password).
 * - `damaged_keys`: the server accepted the credentials but the wrapped keys did not open (tampering or corruption),
 *   or it offered an older key epoch than this device has already seen (rollback after a rotation).
 * - `unsafe_kdf`: the server offered Argon2id parameters below the floor (refused before any Argon2 work).
 * - `invalid_recovery_code`: the recovery code is not 32 base32 characters.
 * - `not_signed_in`: the flow needs an unlocked account and there is none.
 * - `invalid_username` / `invalid_email` / `identifier_required`: the identifier is malformed or missing (sign-up,
 *   add email, set username).
 * - `unsupported_auth`: the server's prelogin names an auth version (D21) this client does not speak.
 * - `conflict_username`: the server answered 409 `conflict_username` (the name is taken).
 * - `escrow_unavailable`: Recoverable mode needs the server's escrow key and it offers none (or an unusable one).
 */
export type AccountErrorCode =
  | 'invalid_credentials' | 'damaged_keys' | 'unsafe_kdf' | 'invalid_recovery_code' | 'not_signed_in'
  | 'invalid_username' | 'invalid_email' | 'identifier_required' | 'unsupported_auth' | 'conflict_username'
  | 'escrow_unavailable';

const ACCOUNT_ERROR_MESSAGES: Record<AccountErrorCode, string> = {
  invalid_credentials: 'Email, password or recovery code is incorrect',
  damaged_keys: 'Wrong password or damaged keys',
  unsafe_kdf: 'The server offered unsafe password settings',
  invalid_recovery_code: 'A recovery code has 32 characters',
  not_signed_in: 'Not signed in',
  invalid_username: 'A username has 3 to 32 letters, digits, dots, dashes or underscores',
  invalid_email: 'Enter a valid email address',
  identifier_required: 'Enter an email address or a username',
  unsupported_auth: 'This server uses a sign-in method this app does not support',
  conflict_username: 'That username is taken',
  escrow_unavailable: 'The server does not offer email recovery',
};

export class AccountError extends Error {
  constructor(readonly code: AccountErrorCode) {
    super(ACCOUNT_ERROR_MESSAGES[code]);
    this.name = 'AccountError';
  }
}

/**
 * Sent as `nameSealed` when the account key is not known yet (password and recovery sign-in: the server wants a
 * device before it hands out the wrapped keys). b64url of one zero byte: valid on the wire, never opens. A later
 * request with the real sealed name replaces it. See the W3-B report (open issue: device rename route).
 */
export const UNSEALED_DEVICE_NAME = 'AA';

/** The desktop bearer token stored by AccountClient, for `HttpClientOptions.auth.token`. */
export async function loadSyncToken(secrets: ISecretStore): Promise<string | null> {
  const b = await secrets.get('sync.token');
  if (!b) return null;
  try {
    return utf8Decode(b);
  } catch {
    return null;
  }
}

function httpStatus(e: unknown): number | undefined {
  return e instanceof SyncHttpError ? e.status : undefined;
}

/** 401/403 from an auth route means the credentials (or current password) were refused. */
function mapCredentialError(e: unknown): unknown {
  const s = httpStatus(e);
  return s === 401 || s === 403 ? new AccountError('invalid_credentials') : e;
}

/** Sign-up and username changes: 409 `conflict_username`, else the credential mapping. */
function mapNameError(e: unknown): unknown {
  if (e instanceof SyncHttpError && e.body?.error === 'conflict_username') return new AccountError('conflict_username');
  return mapCredentialError(e);
}

/** Unwrap failures become `damaged_keys`; the AuthError (and its message) is dropped. */
function mapUnlockError(e: unknown): unknown {
  return e instanceof AuthError ? new AccountError('damaged_keys') : e;
}

export class AccountClient {
  private readonly d: AccountClientDeps;
  private readonly random: RandomSource;
  private current: UnlockedAccount | null = null;
  private email: string | null = null;
  /** The identifier used to sign in (in memory only); prelogin fallback when the server gives no `kdf`. */
  private login: string | null = null;
  private profileCache: { sealed: string; profile: AccountProfile } | null = null;
  private reencrypt = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(d: AccountClientDeps) {
    this.d = d;
    this.random = d.random ?? defaultRandom;
  }

  /** The unlocked account of this device, or null when signed out / locked. */
  get unlocked(): UnlockedAccount | null {
    return this.current;
  }

  /**
   * True after `rotateKeys` (new epoch) or `startOver` (server records wiped) until consumed: the engine must
   * re-encrypt and re-push every local record. In memory only. After `startOver` it is informational: the engine
   * detects the new account id / record-id key itself (persisted fingerprint, 0150 R1 H2) and re-uploads, even when
   * the process died before the flag was consumed. After `rotateKeys` a lost flag only means records stay under the
   * old epoch (still readable) until they next change.
   */
  get needsReencrypt(): boolean {
    return this.reencrypt;
  }

  /** Returns `needsReencrypt` and clears it. Call when the engine starts the full re-encryption. */
  consumeReencrypt(): boolean {
    const r = this.reencrypt;
    this.reencrypt = false;
    return r;
  }

  /**
   * Returns the recovery code (the UI MUST show it and require re-typing 4 random characters before continuing) and
   * the sign-up checkbox value `syncWriting` (the host passes it to `engine.setSyncWriting`; the engine owns the
   * setting record, 0235 section 13).
   *
   * Object form: at least one of `email` / `username` (D1). Recoverable mode (an escrow wrap of the account key, D6/D8)
   * is set up when an email is given, the server offers escrow and `private` is not set. The legacy form
   * `signUp(email, password, consent)` is kept.
   */
  signUp(opts: SignUpOptions): Promise<{ recoveryCode: string; syncWriting: boolean }>;
  signUp(email: string, password: string, consent: SignupRequest['consent']):
    Promise<{ recoveryCode: string; syncWriting: boolean }>;
  signUp(a: SignUpOptions | string, password?: string, consent?: SignupRequest['consent']):
    Promise<{ recoveryCode: string; syncWriting: boolean }> {
    const o: SignUpOptions = typeof a === 'string' ? { email: a, password: password ?? '', consent: consent! } : a;
    return this.serial(async () => {
      const email = o.email?.trim() || undefined;
      let username: string | undefined;
      if (o.username !== undefined && o.username.trim() !== '') {
        username = normaliseUsername(o.username) ?? undefined;
        if (!username) throw new AccountError('invalid_username');
      }
      if (!email && !username) throw new AccountError('identifier_required');
      if (email && loginKind(email) !== 'email') throw new AccountError('invalid_email');
      await this.checkStrength(o.password, identityUserInputs(email, username));
      const { accountId, material, unlocked, recoveryCode } = await createAccountMaterial({
        password: o.password, random: this.random, kdf: this.d.kdf, kdfCost: this.d.kdfCost,
      });
      // Recoverable mode needs an email, a server escrow key and the user not opting out.
      if (email && !o.private) {
        const escrow = await this.serverEscrow();
        if (escrow) material.escrowWrap = await makeEscrowWrap(unlocked, escrow, this.random);
      }
      // With a username the address is not the login: it is pending until verified (emailRev passes pendingRev 0,
      // then profile() promotes it); an email-only account keeps `email` (its login, with the verify banner).
      const profile: AccountProfile = {
        ...(email && !username ? { email } : {}),
        ...(email && username ? { emailPending: email, pendingRev: 0 } : {}),
        ...(username ? { username } : {}),
      };
      const profileSealed = await sealProfile(unlocked, profile, this.random);
      // The server answers an already-registered address exactly like a new one (and mails the owner), so success
      // here does not prove the account exists; the first authenticated call then fails with 401 ('locked').
      let res: SessionResponse;
      try {
        res = await this.d.api.signup({
          ...(email ? { email } : {}), ...(username ? { username } : {}), accountId, material,
          device: await this.device(unlocked), consent: o.consent, profileSealed, ...this.tokenFlag(),
        });
      } catch (e) {
        throw mapNameError(e);
      }
      await this.establish(unlocked, username ? null : email ?? null, res, username ?? email ?? null);
      this.profileCache = { sealed: profileSealed, profile };
      return { recoveryCode, syncWriting: o.syncWriting === true };
    });
  }

  /** `login` is an email or a username (an `@` means email). Refuses KDF params below floor and unknown auth versions. */
  signIn(login: string, password: string): Promise<void> {
    return this.serial(async () => {
      const id = this.normaliseLogin(login);
      const { authKey, kek } = await this.deriveFor(id, password);
      try {
        let res: SessionResponse;
        try {
          res = await this.d.api.login({
            login: id, authKey: b64urlEncode(authKey), device: this.placeholderDevice(), ...this.tokenFlag(),
          });
        } catch (e) {
          throw mapCredentialError(e);
        }
        let u: UnlockedAccount;
        try {
          u = await unlockWithPassword(res.accountId, kek, res.wrappedAk, res.wrappedRecordIdKey, res.keysets,
            res.currentEpoch);
        } catch (e) {
          throw mapUnlockError(e);
        }
        await this.checkEpochFloor(u);
        await this.establish(u, loginKind(id) === 'email' ? id : null, res, id);
        // The login had to carry a placeholder name (no account key yet); store the real sealed one. Best effort.
        try { await this.d.api.setDeviceName({ nameSealed: (await this.device(u)).nameSealed }); } catch { /* cosmetic */ }
      } finally {
        authKey.fill(0);
        kek.fill(0);
      }
    });
  }

  /**
   * Recovery: `recover` opens a recovery session, the code unwraps the account key, then ONE `PUT keys` sets the
   * new password and a NEW recovery code (the used code is spent) and carries this device, so the server answers a
   * normal session (0235 D9a) and no second Argon2 or identifier is needed. `login` is an email or a username.
   */
  signInWithRecoveryCode(login: string, code: string, newPassword: string): Promise<{ recoveryCode: string }> {
    return this.serial(async () => {
      const id = this.normaliseLogin(login);
      try {
        parseRecoveryCode(code).fill(0);
      } catch {
        throw new AccountError('invalid_recovery_code');
      }
      await this.checkStrength(newPassword, identityUserInputs(id));
      const recoveryAuthKey = await recoveryAuthKeyFor(code);
      let rec: SessionResponse;
      try {
        rec = await this.d.api.recover({
          login: id, recoveryAuthKey, device: this.placeholderDevice(), ...this.tokenFlag(),
        });
      } catch (e) {
        throw mapCredentialError(e);
      }
      // The bearer client reads the token from the store; the recovery session is only good for PUT keys.
      if (rec.token) await this.d.secrets.set('sync.token', utf8Encode(rec.token));
      let u: UnlockedAccount;
      try {
        u = await unlockWithRecoveryCode(rec.accountId, code, rec.wrappedAk, rec.wrappedRecordIdKey, rec.keysets,
          rec.currentEpoch);
      } catch (e) {
        await this.d.secrets.delete('sync.token');
        throw mapUnlockError(e);
      }
      try {
        await this.checkEpochFloor(u);
      } catch (e) {
        await this.d.secrets.delete('sync.token');
        throw e;
      }
      const pw = await rewrapForNewPassword(u, newPassword, this.kdfOpts());
      const next = await newRecoveryWrap(u, this.random);
      let res: SessionResponse | void;
      try {
        res = await this.d.api.keys({
          kind: 'password', currentAuthKey: recoveryAuthKey, kdf: pw.kdf, authKey: pw.authKey,
          wrappedAkPassword: pw.wrappedAkPassword, signOutOthers: true,
          recoveryAuthKey: next.recoveryAuthKey, wrappedAkRecovery: next.wrappedAkRecovery,
          device: await this.device(u), ...this.tokenFlag(),
        });
      } finally {
        // Spent either way: the server dropped the recovery session on success.
        await this.d.secrets.delete('sync.token');
      }
      if (!res) {
        // A server that does not answer a session here (pre-0235): sign in with the new password's auth key.
        try {
          res = await this.d.api.login({ login: id, authKey: pw.authKey, device: await this.device(u), ...this.tokenFlag() });
        } catch (e) {
          throw mapCredentialError(e);
        }
      }
      if (res.accountId !== u.accountId) throw new AccountError('damaged_keys');
      await this.establish(u, loginKind(id) === 'email' ? id : null, res, id);
      return { recoveryCode: next.recoveryCode };
    });
  }

  /**
   * Restore a remembered device from ISecretStore without contacting the server. Nothing stored → null and status
   * 'locked'. A damaged blob, or a store that cannot read it (e.g. a value it can no longer decrypt), is deleted
   * (with the token) → null and 'locked'.
   */
  resume(): Promise<UnlockedAccount | null> {
    return this.serial(async () => {
      let blob: Uint8Array | null;
      try {
        blob = await this.d.secrets.get('sync.unlocked');
      } catch {
        await this.dropStoredSecrets();
        this.d.status.set({ state: 'locked', error: undefined });
        return null;
      }
      if (!blob) {
        this.d.status.set({ state: 'locked', error: undefined });
        return null;
      }
      let u: UnlockedAccount;
      try {
        u = deserializeUnlocked(blob);
      } catch {
        await this.dropStoredSecrets();
        this.d.status.set({ state: 'locked', error: undefined });
        return null;
      } finally {
        blob.fill(0);
      }
      this.current = u;
      this.d.status.set({ state: 'idle', error: undefined });
      await this.d.onUnlocked?.(u);
      return u;
    });
  }

  /** Verifies `current` (its auth key goes to the server), re-wraps the SAME account key under `next`. */
  changePassword(current: string, next: string, signOutOthers: boolean): Promise<void> {
    return this.serial(async () => {
      const u = this.requireUnlocked();
      const acct = await this.d.api.account();
      await this.checkStrength(next, identityUserInputs(this.login, this.email, this.profileCache?.profile.email,
        this.profileCache?.profile.username));
      const currentAuthKey = await this.currentAuthKey(current, acct);
      const pw = await rewrapForNewPassword(u, next, this.kdfOpts());
      try {
        await this.d.api.keys({
          kind: 'password', currentAuthKey, kdf: pw.kdf, authKey: pw.authKey, wrappedAkPassword: pw.wrappedAkPassword,
          signOutOthers,
        });
      } catch (e) {
        throw mapCredentialError(e);
      }
    });
  }

  /** New recovery code; the old one stops working. */
  regenerateRecoveryCode(currentPassword: string): Promise<{ recoveryCode: string }> {
    return this.serial(async () => {
      const u = this.requireUnlocked();
      const currentAuthKey = await this.currentAuthKey(currentPassword);
      const next = await newRecoveryWrap(u, this.random);
      try {
        await this.d.api.keys({
          kind: 'recovery', currentAuthKey, recoveryAuthKey: next.recoveryAuthKey, wrappedAkRecovery: next.wrappedAkRecovery,
        });
      } catch (e) {
        throw mapCredentialError(e);
      }
      return { recoveryCode: next.recoveryCode };
    });
  }

  /**
   * Suspected compromise: new account key and epoch, new password slot (same password, fresh salt) and a new
   * recovery code; the server revokes every other session. Sets `needsReencrypt`: the engine then re-encrypts
   * everything under the new epoch. In Recoverable mode a fresh escrow wrap (for the NEW account key) and the
   * re-sealed profile go in the same request, so rotating keeps the mode (0235 D7). Awaits `beforeKeyChange` first.
   */
  rotateKeys(currentPassword: string): Promise<{ recoveryCode: string }> {
    return this.serial(async () => {
      const u = this.requireUnlocked();
      const acct = await this.d.api.account();
      const currentAuthKey = await this.currentAuthKey(currentPassword, acct);
      const escrow = acct.mode === 'recoverable' ? await this.requireEscrow() : null;
      const profile = await this.readProfile(u, acct);
      await this.d.beforeKeyChange?.();
      try {
        const r = await rotateAccountKey(u, currentPassword, this.random, { kdf: this.d.kdf, kdfCost: this.d.kdfCost });
        const profileSealed = await sealProfile(r.unlocked, profile, this.random);
        const escrowWrap = escrow ? await makeEscrowWrap(r.unlocked, escrow, this.random) : undefined;
        try {
          await this.d.api.keys({
            kind: 'rotate', currentAuthKey, material: r.material, profileSealed, ...(escrowWrap ? { escrowWrap } : {}),
          });
        } catch (e) {
          zeroUnlocked(r.unlocked);
          throw mapCredentialError(e);
        }
        await this.adoptRotated(r.unlocked, profileSealed, profile);
        return { recoveryCode: r.recoveryCode };
      } catch (e) {
        await this.d.onUnlocked?.(u);   // restart the engine the host stopped; the keys did not change
        throw e;
      }
    });
  }

  /**
   * 0235 D7/D8. `'private'` ("Only I can unlock"): awaits `beforeKeyChange`, rotates the account key and sends
   * `PUT keys {kind:'rotate', escrowWrap:null, profileSealed}` (the server drops the escrow); returns the NEW recovery
   * code, sets `needsReencrypt` and signs out the other devices. `purgeHistory` (default true) also deletes the
   * server's history in the same transaction. `'recoverable'`: `PUT keys {kind:'escrow'}` with a wrap of the current
   * account key (needs a verified email; the server decides); no new code. Already in that mode: nothing happens.
   */
  setMode(mode: 'private' | 'recoverable', password: string, opts: { purgeHistory?: boolean } = {}):
    Promise<{ recoveryCode?: string }> {
    return this.serial(async () => {
      const u = this.requireUnlocked();
      const acct = await this.d.api.account();
      if (mode === 'recoverable') {
        // A stale wrap (the account key changed since) is refreshed by choosing Recoverable again.
        if (acct.mode === 'recoverable' && acct.escrowStale !== true) return {};
        const escrow = await this.requireEscrow();
        const currentAuthKey = await this.currentAuthKey(password, acct);
        const escrowWrap = await makeEscrowWrap(u, escrow, this.random);
        try {
          await this.d.api.keys({ kind: 'escrow', currentAuthKey, escrowWrap });
        } catch (e) {
          throw mapCredentialError(e);
        }
        return {};
      }
      // A stored escrow wrap (even while the mode reads private, e.g. an unverified email) must still be dropped.
      if (acct.mode === 'private' && acct.escrowStored !== true) return {};
      const currentAuthKey = await this.currentAuthKey(password, acct);
      const profile = await this.readProfile(u, acct);
      await this.d.beforeKeyChange?.();
      try {
        const r = await rotateAccountKey(u, password, this.random, { kdf: this.d.kdf, kdfCost: this.d.kdfCost });
        const profileSealed = await sealProfile(r.unlocked, profile, this.random);
        try {
          await this.d.api.keys({
            kind: 'rotate', currentAuthKey, material: r.material, escrowWrap: null, profileSealed,
            purgeHistory: opts.purgeHistory ?? true,
          });
        } catch (e) {
          zeroUnlocked(r.unlocked);
          throw mapCredentialError(e);
        }
        await this.adoptRotated(r.unlocked, profileSealed, profile);
        return { recoveryCode: r.recoveryCode };
      } catch (e) {
        await this.d.onUnlocked?.(u);
        throw e;
      }
    });
  }

  /**
   * The mode the server reports for this account (`recoverable` only while its escrow wrap is current and the email
   * verified; `escrowStale` means a re-wrap is on offer via `setMode('recoverable')`).
   */
  mode(): Promise<{ mode: 'recoverable' | 'private'; escrowStale: boolean; escrowStored: boolean }> {
    return this.serial(async () => {
      this.requireUnlocked();
      const a = await this.d.api.account();
      return { mode: a.mode ?? 'private', escrowStale: a.escrowStale === true, escrowStored: a.escrowStored === true };
    });
  }

  /**
   * Add or change the email: the server mails a verification link; the profile records `emailPending` plus
   * `pendingRev = account().emailRev`, and `profile()` promotes it once the server's `emailRev` is higher (D4).
   */
  addOrChangeEmail(email: string, password: string): Promise<void> {
    return this.serial(async () => {
      const u = this.requireUnlocked();
      const addr = email.trim();
      if (loginKind(addr) !== 'email') throw new AccountError('invalid_email');
      const acct = await this.d.api.account();
      const currentAuthKey = await this.currentAuthKey(password, acct);
      const profile = await this.readProfile(u, acct);
      try {
        await this.d.api.addEmail({ email: addr, currentAuthKey });
      } catch (e) {
        throw mapCredentialError(e);
      }
      const after = await this.d.api.account();
      await this.writeProfile(u, { ...profile, emailPending: addr, pendingRev: after.emailRev ?? 0 });
    });
  }

  /** Mails the pending email's verification link again (session auth, no password; the pending address comes from the sealed profile). */
  resendEmailVerification(): Promise<void> {
    return this.serial(async () => {
      const u = this.requireUnlocked();
      const profile = await this.readProfile(u, await this.d.api.account());
      if (!profile.emailPending) return;
      await this.d.api.resendEmailVerification(profile.emailPending);
    });
  }

  /** Removes the email (the server requires private mode first, D8) and clears it from the profile. */
  removeEmail(password: string): Promise<void> {
    return this.serial(async () => {
      const u = this.requireUnlocked();
      const acct = await this.d.api.account();
      const currentAuthKey = await this.currentAuthKey(password, acct);
      const profile = await this.readProfile(u, acct);
      try {
        await this.d.api.removeEmail({ currentAuthKey });
      } catch (e) {
        throw mapCredentialError(e);
      }
      const { email: _e, emailPending: _p, pendingRev: _r, ...rest } = profile;
      await this.writeProfile(u, rest);
    });
  }

  /** Sets (or changes) the username and records it in the profile. */
  setUsername(name: string, password: string): Promise<void> {
    return this.serial(async () => {
      const u = this.requireUnlocked();
      const username = normaliseUsername(name);
      if (!username) throw new AccountError('invalid_username');
      const acct = await this.d.api.account();
      const currentAuthKey = await this.currentAuthKey(password, acct);
      const profile = await this.readProfile(u, acct);
      try {
        await this.d.api.setUsername({ username, currentAuthKey });
      } catch (e) {
        throw mapNameError(e);
      }
      await this.writeProfile(u, { ...profile, username });
    });
  }

  /**
   * The account's sealed profile (email, pending email, username), opened with the account key and cached. When the
   * server's `emailRev` has passed `pendingRev` the pending address is promoted to `email` (and the profile
   * re-sealed). An account without a sealed profile (pre-0235 server) yields its legacy `email` field.
   */
  profile(): Promise<AccountProfile> {
    return this.serial(async () => {
      const u = this.requireUnlocked();
      const acct = await this.d.api.account();
      const p = await this.readProfile(u, acct);
      if (p.emailPending !== undefined && acct.emailRev !== undefined && acct.emailRev > (p.pendingRev ?? 0)) {
        const { emailPending, pendingRev: _r, ...rest } = p;
        const promoted: AccountProfile = { ...rest, email: emailPending };
        try {
          await this.writeProfile(u, promoted);
        } catch {
          // Offline or refused: show the promoted value anyway; the next call tries again.
        }
        this.noteEmail(promoted.email);
        return promoted;
      }
      this.noteEmail(p.email);
      return p;
    });
  }

  /**
   * The password's auth key (b64url), for host calls that need `currentAuthKey` themselves, e.g. a user-initiated
   * "Sync my writing" turn-off (`records/purge`, 0235 section 14 A3). Never log or store it.
   */
  currentAuthKeyFor(password: string): Promise<string> {
    return this.serial(async () => {
      this.requireUnlocked();
      return this.currentAuthKey(password);
    });
  }

  /** Deletes the server's history (30-day versions) for this account; the password is re-checked there. */
  deleteHistory(password: string): Promise<void> {
    return this.serial(async () => {
      this.requireUnlocked();
      const currentAuthKey = await this.currentAuthKey(password);
      try {
        await this.d.api.deleteHistory({ currentAuthKey });
      } catch (e) {
        throw mapCredentialError(e);
      }
    });
  }

  /** What the reset link will do (does not consume the token): `recoverable` = restore by email, else start over. */
  resetMode(token: string): Promise<'recoverable' | 'private'> {
    return this.serial(async () => (await this.d.api.resetCheck(token)).mode);
  }

  /**
   * Restore by email link (Recoverable mode, 0235 D9): `reset/restore` consumes the token and hands back a recovery
   * session plus the account key; one `PUT keys {kind:'password'}` then sets the new password and a new recovery
   * code. With `signIn` the request carries this device and the answer is a normal session; otherwise the local keys
   * are dropped and the user signs in later. Returns the new recovery code (the UI MUST show it).
   */
  restoreWithEmailLink(token: string, newPassword: string, opts: { signIn: boolean }): Promise<{ recoveryCode: string }> {
    return this.serial(async () => {
      await this.checkStrength(newPassword, identityUserInputs(this.login, this.email));
      const res = await this.d.api.resetRestore({ token, device: this.placeholderDevice(), ...this.tokenFlag() });
      // The recovery session is only good for PUT keys; the bearer client reads its token from the store.
      if (res.token) await this.d.secrets.set('sync.token', utf8Encode(res.token));
      let u: UnlockedAccount;
      let ak: Uint8Array | null = null;
      try {
        ak = b64urlDecode(res.accountKey);
        u = await unlockWithAccountKey(res.accountId, ak, res.wrappedRecordIdKey, res.keysets, res.currentEpoch);
        await this.checkEpochFloor(u);
      } catch (e) {
        await this.d.secrets.delete('sync.token');
        throw mapUnlockError(e);
      } finally {
        ak?.fill(0);
      }
      const pw = await rewrapForNewPassword(u, newPassword, this.kdfOpts());
      const next = await newRecoveryWrap(u, this.random);
      let session: SessionResponse | void;
      try {
        session = await this.d.api.keys({
          kind: 'password', currentAuthKey: pw.authKey, kdf: pw.kdf, authKey: pw.authKey,
          wrappedAkPassword: pw.wrappedAkPassword, signOutOthers: true,
          recoveryAuthKey: next.recoveryAuthKey, wrappedAkRecovery: next.wrappedAkRecovery,
          ...(opts.signIn ? { device: await this.device(u), ...this.tokenFlag() } : {}),
        });
      } catch (e) {
        zeroUnlocked(u);
        throw mapCredentialError(e);
      } finally {
        await this.d.secrets.delete('sync.token');
      }
      if (!opts.signIn) {
        zeroUnlocked(u);
        await this.dropStoredSecrets();
        return { recoveryCode: next.recoveryCode };
      }
      if (!session || session.accountId !== u.accountId) {
        zeroUnlocked(u);
        throw new AccountError(session ? 'damaged_keys' : 'not_signed_in');
      }
      this.reencrypt = true;
      await this.establish(u, null, session, null);
      return { recoveryCode: next.recoveryCode };
    });
  }

  /**
   * Reset-by-email without a usable escrow ("start over", D9c): brand-new keys for the same account; the server wipes
   * its records. `email` is the address retyped by the user (the server compares its HMAC; it lets the client seal its
   * profile). Sets `needsReencrypt` so the engine re-uploads this device's data under the new keys.
   */
  startOver(token: string, password: string, email?: string): Promise<{ recoveryCode: string }> {
    return this.serial(async () => {
      const addr = email?.trim() || undefined;
      if (addr && loginKind(addr) !== 'email') throw new AccountError('invalid_email');
      const username = this.profileCache?.profile.username
        ?? (this.login && loginKind(this.login) === 'user' ? this.login : undefined);
      await this.checkStrength(password, identityUserInputs(addr, this.email, username));
      const { accountId, material, unlocked, recoveryCode } = await createAccountMaterial({
        password, random: this.random, kdf: this.d.kdf, kdfCost: this.d.kdfCost,
      });
      const profile: AccountProfile = { ...(addr ? { email: addr } : {}), ...(username ? { username } : {}) };
      const profileSealed = await sealProfile(unlocked, profile, this.random);
      // The material is bound (AAD) to the NEW account id, so the request carries it and the server re-keys the
      // account under it (its records are wiped anyway).
      const req: ResetConfirmRequest = {
        token, accountId, material, device: await this.device(unlocked), ...(addr ? { email: addr } : {}), profileSealed,
        ...this.tokenFlag(),
      };
      const res = await this.d.api.resetConfirm(req);
      if (res.accountId !== accountId) throw new AccountError('damaged_keys');
      this.reencrypt = true;
      await this.establish(unlocked, addr ?? this.email, res, this.login);
      this.profileCache = { sealed: profileSealed, profile };
      return { recoveryCode };
    });
  }

  /** Best-effort server logout, then forget the keys and token on this device. */
  signOut(opts: { wipeLocal: boolean }): Promise<void> {
    return this.serial(async () => {
      try {
        await this.d.api.logout();
      } catch {
        // Offline or already signed out: local sign-out still proceeds.
      }
      await this.forget(opts.wipeLocal);
    });
  }

  /** Deletes the account on the server (password re-checked there), then wipes this device. */
  deleteAccount(password: string): Promise<void> {
    return this.serial(async () => {
      const authKey = await this.currentAuthKey(password);
      try {
        await this.d.api.deleteAccount({ authKey });
      } catch (e) {
        throw mapCredentialError(e);
      }
      await this.forget(true);
    });
  }

  // ---------------------------------------------------------------------------------------------------------------

  /** One flow at a time: a sign-out during a sign-in must not interleave with it. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private tokenFlag(): { wantToken?: true } {
    return this.d.wantToken ? { wantToken: true } : {};
  }

  private kdfOpts(): { random: RandomSource; kdf?: KdfFn; kdfCost?: AccountClientDeps['kdfCost'] } {
    return { random: this.random, kdf: this.d.kdf, kdfCost: this.d.kdfCost };
  }

  private requireUnlocked(): UnlockedAccount {
    if (!this.current) throw new AccountError('not_signed_in');
    return this.current;
  }

  /** Before any Argon2 work. */
  private async checkStrength(password: string, userInputs: string[]): Promise<void> {
    const min = this.d.minStrength ?? 3;
    const { score, feedback } = await passwordStrength(password, userInputs);
    if (score < min) throw new WeakPasswordError(score, feedback);
  }

  private async device(u: UnlockedAccount): Promise<DeviceWire> {
    return { id: this.d.deviceId, nameSealed: await sealDeviceName(u, this.d.deviceId, this.d.deviceName(), this.random) };
  }

  private placeholderDevice(): DeviceWire {
    return { id: this.d.deviceId, nameSealed: UNSEALED_DEVICE_NAME };
  }

  /** Email: trimmed. Username: NFKC + lower-case (a malformed one cannot exist, so it is a credentials failure). */
  private normaliseLogin(login: string): string {
    const l = login.trim();
    if (l === '') throw new AccountError('identifier_required');
    if (loginKind(l) === 'email') return l;
    const n = normaliseUsername(l);
    if (!n) throw new AccountError('invalid_credentials');
    return n;
  }

  /** KdfParamsError → unsafe_kdf, before any Argon2 work. */
  private async deriveFromKdf(kdf: KdfParamsJson, password: string): Promise<{ authKey: Uint8Array; kek: Uint8Array }> {
    let params: KdfParams;
    try {
      params = kdfParamsFromJson(kdf);
      validateKdfParams(params);
    } catch (e) {
      if (e instanceof KdfParamsError) throw new AccountError('unsafe_kdf');
      throw e;
    }
    return derivePasswordKeys(password, params, this.d.kdf);
  }

  /** prelogin → refuse an unknown auth version (D21) → parse + floor check → derive. */
  private async deriveFor(login: string, password: string): Promise<{ authKey: Uint8Array; kek: Uint8Array }> {
    const pre = await this.d.api.prelogin({ login });
    if ((pre.auth?.v ?? 1) !== 1) throw new AccountError('unsupported_auth');
    return this.deriveFromKdf(pre.kdf, password);
  }

  /**
   * The current password's auth key (b64url) for `currentAuthKey` / `deleteAccount`; the KEK is discarded. The salt
   * and cost come from `account().kdf` when the server gives them (no identifier needed after a resume), else from a
   * prelogin with the remembered login.
   */
  private async currentAuthKey(password: string, account?: AccountResponse): Promise<string> {
    const acct = account ?? await this.d.api.account();
    let keys: { authKey: Uint8Array; kek: Uint8Array };
    if (acct.kdf) {
      keys = await this.deriveFromKdf(acct.kdf, password);
    } else {
      const login = this.login ?? this.email ?? acct.email ?? null;
      if (!login) throw new AccountError('not_signed_in');
      keys = await this.deriveFor(login, password);
    }
    try {
      return b64urlEncode(keys.authKey);
    } finally {
      keys.authKey.fill(0);
      keys.kek.fill(0);
    }
  }

  /** The server's escrow key (as advertised) when it is usable, else null. */
  private async serverEscrow(): Promise<NonNullable<Awaited<ReturnType<SyncApiClient['info']>>['escrow']> | null> {
    const { escrow } = await this.d.api.info();
    return escrow && await parseEscrowPublicKey(escrow) ? escrow : null;
  }

  private async requireEscrow(): Promise<NonNullable<Awaited<ReturnType<SyncApiClient['info']>>['escrow']>> {
    const e = await this.serverEscrow();
    if (!e) throw new AccountError('escrow_unavailable');
    return e;
  }

  /** The opened profile (cached by its sealed form). No sealed profile: the legacy `email` field, else empty. */
  private async readProfile(u: UnlockedAccount, acct: AccountResponse): Promise<AccountProfile> {
    if (!acct.profileSealed) return acct.email ? { email: acct.email } : {};
    if (this.profileCache?.sealed === acct.profileSealed) return { ...this.profileCache.profile };
    let profile: AccountProfile;
    try {
      profile = await openProfile(u, acct.profileSealed);
    } catch (e) {
      throw mapUnlockError(e);
    }
    this.profileCache = { sealed: acct.profileSealed, profile };
    return { ...profile };
  }

  /** Seal under the current key, store on the server, cache, publish the email in the status. */
  private async writeProfile(u: UnlockedAccount, profile: AccountProfile): Promise<void> {
    const profileSealed = await sealProfile(u, profile, this.random);
    await this.d.api.setProfile({ profileSealed });
    this.profileCache = { sealed: profileSealed, profile };
    this.noteEmail(profile.email);
  }

  private noteEmail(email: string | undefined): void {
    this.email = email ?? null;
    this.d.status.set({ accountEmail: email });
  }

  /** After a successful `PUT keys {kind:'rotate'}`: persist and activate the new keys, then tell the host. */
  private async adoptRotated(next: UnlockedAccount, profileSealed: string, profile: AccountProfile): Promise<void> {
    this.reencrypt = true;
    await this.persist(next);
    this.current = next;
    this.profileCache = { sealed: profileSealed, profile };
    await this.d.onUnlocked?.(next);
  }

  /** Best effort: a store that cannot read a value may not delete it either; the next sign-in overwrites it. */
  private async dropStoredSecrets(): Promise<void> {
    try { await this.d.secrets.delete('sync.unlocked'); } catch { /* see above */ }
    try { await this.d.secrets.delete('sync.token'); } catch { /* see above */ }
  }

  /**
   * Highest key epoch this device has seen for `accountId`: the unlocked account in memory and the one stored as
   * `sync.unlocked` (0150 R1 M4). -1 when neither is for this account.
   */
  private async epochFloor(accountId: string): Promise<number> {
    let floor = this.current?.accountId === accountId ? maxEpoch(this.current.dataKeys) : -1;
    let blob: Uint8Array | null = null;
    try {
      blob = await this.d.secrets.get('sync.unlocked');
    } catch {
      blob = null;
    }
    if (!blob) return floor;
    try {
      const stored = deserializeUnlocked(blob);
      if (stored.accountId === accountId) floor = Math.max(floor, maxEpoch(stored.dataKeys));
      stored.accountKey.fill(0);
      stored.recordIdKey.fill(0);
      for (const k of stored.dataKeys.values()) k.fill(0);
    } catch {
      // Unreadable: no floor from it (resume deals with it).
    } finally {
      blob.fill(0);
    }
    return floor;
  }

  /** Refuse a server that offers fewer key epochs than this device already saw (rollback to an old key). */
  private async checkEpochFloor(u: UnlockedAccount): Promise<void> {
    if (maxEpoch(u.dataKeys) >= await this.epochFloor(u.accountId)) return;
    u.accountKey.fill(0);
    u.recordIdKey.fill(0);
    for (const k of u.dataKeys.values()) k.fill(0);
    throw new AccountError('damaged_keys');
  }

  private async persist(u: UnlockedAccount): Promise<void> {
    const blob = serializeUnlocked(u);
    try {
      await this.d.secrets.set('sync.unlocked', blob);
    } finally {
      blob.fill(0);
    }
  }

  /** Store keys (+ token), publish status, notify the host. `login` is only remembered in memory (prelogin fallback). */
  private async establish(u: UnlockedAccount, email: string | null, res: SessionResponse, login: string | null): Promise<void> {
    await this.persist(u);
    if (res.token) await this.d.secrets.set('sync.token', utf8Encode(res.token));
    this.current = u;
    this.email = email;
    this.login = login;
    this.profileCache = null;
    this.d.status.set({ state: 'idle', accountEmail: email ?? undefined, error: undefined });
    await this.d.onUnlocked?.(u);
  }

  private async forget(wipeLocal: boolean): Promise<void> {
    await this.d.secrets.delete('sync.unlocked');
    await this.d.secrets.delete('sync.token');
    const dropped = this.current;
    this.current = null;
    this.email = null;
    this.login = null;
    this.profileCache = null;
    this.reencrypt = false;
    this.d.status.set({ state: 'signed-out', accountEmail: undefined, lastSyncedAt: undefined, error: undefined, pending: 0, opaque: 0 });
    try {
      await this.d.onSignedOut?.();
      if (wipeLocal) await this.d.onWipe?.();
    } finally {
      // The engine has stopped (onSignedOut): overwrite the key bytes so they do not linger in memory. Best effort:
      // the cipher's non-extractable CryptoKeys and any copies the JS engine made are out of reach.
      if (dropped) zeroUnlocked(dropped);
    }
  }
}

/** Overwrite an unlocked account's key bytes in place (after sign-out). */
export function zeroUnlocked(u: UnlockedAccount): void {
  u.accountKey.fill(0);
  u.recordIdKey.fill(0);
  for (const k of u.dataKeys.values()) k.fill(0);
}
