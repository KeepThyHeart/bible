/**
 * Screen pairing codes: how a projector that opened `/present/screen` first
 * finds the controller that will drive it (design 4a).
 *
 * A screen asks for a short code and shows it (as text and as a QR). A
 * controller that learns the code links it to its own session's join code, and
 * the screen, polling, picks the join code up and follows it as an ordinary
 * viewer.
 *
 * Why a screen never holds a control token: the controller always owns the
 * session, and the only thing a screen can ever learn from this table is a
 * join code, which is the capability every viewer already has. So a leaked or
 * guessed pair code can at worst point a screen at a session; it can never
 * drive one.
 *
 * In memory on purpose. A pair code lives 30 minutes; losing them on a server
 * restart just makes the waiting screen request a new one (it sees a 404).
 */

import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto';

/** Crockford base32: no I, L, O, U. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 6;

export const PAIR_TTL_MS = 30 * 60_000;
/** A linked entry stays readable this long so the polling screen can collect it. */
export const LINKED_GRACE_MS = 10 * 60_000;
export const MAX_PENDING = 500;

interface Entry {
  /** SHA-256 of the screen's secret: only the screen that made the code may read it. */
  secretHash: Buffer;
  expiresAt: number;
  joinCode: string | null;
  /** When it was linked; readable until `linkedAt + LINKED_GRACE_MS`. */
  linkedAt: number | null;
}

const hashSecret = (secret: string): Buffer => createHash('sha256').update(secret).digest();

export type PairRead = { status: 'waiting' } | { status: 'linked'; joinCode: string };

export class ScreenPairs {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly now: () => number = Date.now) {}

  private static newCode(): string {
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
    return code;
  }

  /** Drop everything past its life. Cheap, so it runs lazily on every call. */
  sweep(): void {
    const t = this.now();
    for (const [code, e] of this.entries) {
      if (!this.isLive(e, t)) this.entries.delete(code);
    }
  }

  private isLive(e: Entry, t: number): boolean {
    if (e.linkedAt !== null) return t < e.linkedAt + LINKED_GRACE_MS;
    return t < e.expiresAt;
  }

  private pendingCount(): number {
    let n = 0;
    for (const e of this.entries.values()) if (e.linkedAt === null) n++;
    return n;
  }

  /** A new waiting code, or null when the pending cap is reached. */
  create(): { pairCode: string; expiresAt: string; screenSecret: string } | null {
    this.sweep();
    if (this.pendingCount() >= MAX_PENDING) return null;

    let code = ScreenPairs.newCode();
    while (this.entries.has(code)) code = ScreenPairs.newCode();
    const expiresAt = this.now() + PAIR_TTL_MS;
    // 128 bits: reading a code (and so its join code) needs it, so codes cannot be enumerated.
    const screenSecret = randomBytes(16).toString('base64url');
    this.entries.set(code, { secretHash: hashSecret(screenSecret), expiresAt, joinCode: null, linkedAt: null });
    return { pairCode: code, expiresAt: new Date(expiresAt).toISOString(), screenSecret };
  }

  /** What a screen sees; null when unknown, expired, or the secret is missing or wrong (constant-time compare). */
  read(code: string, secret: string | undefined): PairRead | null {
    this.sweep();
    const e = this.entries.get(code);
    if (!e || typeof secret !== 'string' || !timingSafeEqual(hashSecret(secret), e.secretHash)) return null;
    return e.joinCode !== null ? { status: 'linked', joinCode: e.joinCode } : { status: 'waiting' };
  }

  /** Link a waiting code to a join code. False when unknown, expired or already linked. */
  link(code: string, joinCode: string): boolean {
    this.sweep();
    const e = this.entries.get(code);
    if (!e || e.joinCode !== null) return false;
    e.joinCode = joinCode;
    e.linkedAt = this.now();
    return true;
  }

  get size(): number {
    return this.entries.size;
  }
}
