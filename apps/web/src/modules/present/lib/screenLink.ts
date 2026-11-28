/**
 * Screen pairing on the client (design 4b): the pair-code helpers and the
 * three calls a screen and a controller make to meet.
 *
 * Imported by the light viewer bundle as well as the Presenter, so it holds no
 * i18n and no stores (the ControllerSession import is type-only).
 */

import { API_BASE } from '../../../utils/apiUrl';
import type { ControllerSession } from '../stores/presentStore';

/** Crockford base32, six characters. */
export const PAIR_CODE = /^[0-9A-HJKMNP-TV-Z]{6}$/;

/** The viewer's remembered join code (localStorage). */
export const SCREEN_LINK_KEY = 'present-screen-link';


/** Upper-case, strip spaces and dashes, map the look-alikes (I, L to 1; O to 0). Null when not a code. */
export function normalizePairCode(input: string): string | null {
  const code = input
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
  return PAIR_CODE.test(code) ? code : null;
}

/** `ABC 123`: what is shown and read aloud. */
export function formatPairCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

/** `X-Screen-Secret`: proves a poll comes from the screen that made the code. */
const SECRET_HEADER = 'X-Screen-Secret';

const JOIN_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * Fold a typed or linked join code to the canonical 8-character Crockford form
 * (the same rule as the server's `normalizeJoinCode`), or null when it cannot be one.
 */
export function normalizeJoinCode(input: string): string | null {
  const code = input
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
  if (code.length !== 8) return null;
  for (const ch of code) if (!JOIN_CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/** What a screen needs to keep: the code it shows, and the secret that lets it read the code's state. */
export interface ScreenCode {
  pairCode: string;
  expiresAt: string;
  screenSecret: string;
}

export async function requestScreenCode(): Promise<ScreenCode | null> {
  try {
    const res = await fetch(`${API_BASE}/api/present/screens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { pairCode?: string; expiresAt?: string; screenSecret?: string };
    return body.pairCode && body.expiresAt && body.screenSecret
      ? { pairCode: body.pairCode, expiresAt: body.expiresAt, screenSecret: body.screenSecret }
      : null;
  } catch {
    return null;
  }
}

/**
 * `gone` is a definite answer (404 or 410: unknown, expired, or the server
 * restarted); `error` is anything else (offline, 5xx, throttled), after which
 * the caller keeps what it has and retries later.
 */
export type ScreenRead =
  | { status: 'waiting' }
  | { status: 'linked'; joinCode: string }
  | { status: 'gone' }
  | { status: 'error' };

export async function readScreenCode(code: string, screenSecret: string): Promise<ScreenRead> {
  try {
    const res = await fetch(`${API_BASE}/api/present/screens/${encodeURIComponent(code)}`, {
      headers: { [SECRET_HEADER]: screenSecret },
    });
    if (res.status === 404 || res.status === 410) return { status: 'gone' };
    if (!res.ok) return { status: 'error' };
    const body = (await res.json()) as { status?: string; joinCode?: string };
    if (body.status === 'linked' && body.joinCode) return { status: 'linked', joinCode: body.joinCode };
    return body.status === 'waiting' ? { status: 'waiting' } : { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}

export type LinkOutcome = 'ok' | 'unknown' | 'ended' | 'throttled' | 'error';

/** Point a waiting screen at this controller's session. */
export async function linkScreen(session: ControllerSession, pairCode: string): Promise<LinkOutcome> {
  try {
    const res = await fetch(`${API_BASE}/api/present/s/${session.sessionId}/screens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Present-Token': session.controlToken },
      body: JSON.stringify({ pairCode }),
    });
    if (res.ok) return 'ok';
    // 404 is an unknown, expired or already-linked code; 410 is a session that ended or expired.
    if (res.status === 410) return 'ended';
    if (res.status === 429) return 'throttled';
    return res.status === 404 ? 'unknown' : 'error';
  } catch {
    return 'error';
  }
}

// The pairing link itself lives in controlLink.ts: the app's entry chunk reads it at boot
// (binding.ts) and must not pull in this module's fetch code (check-entry-chunk).
export { buildPairLink, parsePairLink } from './controlLink';
