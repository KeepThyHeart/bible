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

/** `/present/p/<code>`, with the code as the first capture. */
const PAIR_PATH = /^\/present\/p\/([0-9A-HJKMNP-TV-Z]{6})\/?$/;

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

export async function requestScreenCode(): Promise<{ pairCode: string; expiresAt: string } | null> {
  try {
    const res = await fetch(`${API_BASE}/api/present/screens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { pairCode?: string; expiresAt?: string };
    return body.pairCode && body.expiresAt ? { pairCode: body.pairCode, expiresAt: body.expiresAt } : null;
  } catch {
    return null;
  }
}

/** Null means gone (unknown, expired, or the server restarted) or unreachable. */
export async function readScreenCode(
  code: string,
): Promise<{ status: 'waiting' } | { status: 'linked'; joinCode: string } | null> {
  try {
    const res = await fetch(`${API_BASE}/api/present/screens/${encodeURIComponent(code)}`);
    if (!res.ok) return null;
    const body = (await res.json()) as { status?: string; joinCode?: string };
    if (body.status === 'linked' && body.joinCode) return { status: 'linked', joinCode: body.joinCode };
    return body.status === 'waiting' ? { status: 'waiting' } : null;
  } catch {
    return null;
  }
}

/** Point a waiting screen at this controller's session. */
export async function linkScreen(session: ControllerSession, pairCode: string): Promise<'ok' | 'unknown' | 'error'> {
  try {
    const res = await fetch(`${API_BASE}/api/present/s/${session.sessionId}/screens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Present-Token': session.controlToken },
      body: JSON.stringify({ pairCode }),
    });
    if (res.ok) return 'ok';
    // 404 is an unknown, expired or already-linked code (or a dead session, which
    // the session machinery reports on its own).
    return res.status === 404 ? 'unknown' : 'error';
  } catch {
    return 'error';
  }
}

/** The URL a controller opens by scanning the screen's QR. Nothing privileged. */
export function buildPairLink(pairCode: string, origin?: string): string {
  const base = origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  return `${base}/present/p/${pairCode}`;
}

export function parsePairLink(pathname: string): string | null {
  const match = PAIR_PATH.exec(pathname);
  return match ? match[1] : null;
}
