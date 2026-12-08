import { BlockList, isIP } from 'node:net';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { clientKeyFor } from '../../utils/clientQuota.js';

export interface OperatorAuth {
  readonly enabled: boolean;
  ipAllowed(ip: string | undefined): boolean;
  login(ip: string, token: unknown): { ok: true; sessionId: string; maxAgeSec: number } | { ok: false; reason: 'denied' | 'limited' };
  /** True when at least one valid allow-list entry exists (independent of the token). */
  readonly hasAllowList: boolean;
  checkRequest(headers: { cookie?: string; authorization?: string }, ip?: string): boolean;
  /** Like checkRequest, but failed Bearer attempts are charged to the login limiter of `ip`. */
  checkRequestDetailed(headers: { cookie?: string; authorization?: string }, ip: string | undefined): 'ok' | 'denied' | 'limited';
  logout(cookieHeader: string | undefined): void;
  readonly cookieName: 'kth_stats';
}

const COOKIE = 'kth_stats' as const;

function sha(s: string): Buffer {
  return createHash('sha256').update(s).digest();
}

function normalize(ip: string): string {
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  return m ? m[1] : ip;
}

export function createOperatorAuth(opts: {
  token: string;
  allowIps: readonly string[];
  now?: () => number;
  sessionTtlSec?: number;
  loginLimit?: number;
}): OperatorAuth {
  const now = opts.now ?? Date.now;
  const ttlSec = opts.sessionTtlSec ?? 3600;
  const limit = opts.loginLimit ?? 5;
  const tokenHash = sha(opts.token);

  const list = new BlockList();
  let entries = 0;
  for (const raw of opts.allowIps) {
    const [addr0, bits] = raw.trim().split('/');
    const addr = normalize(addr0);
    const v = isIP(addr);
    if (!v) continue;
    const fam = v === 4 ? 'ipv4' : 'ipv6';
    try {
      if (bits === undefined) list.addAddress(addr, fam);
      else {
        // A mapped-v4 range given as ::ffff:a.b.c.d/N would need N-96; keep it simple and treat it as v4 only if N <= 32.
        list.addSubnet(addr, Number(bits), fam);
      }
      entries++;
    } catch {
      /* skip invalid entry */
    }
  }
  const enabled = opts.token.length > 0 && entries > 0;

  const sessions = new Map<string, number>(); // id -> expiry ms
  const attempts = new Map<string, number[]>(); // client key -> attempt times

  function sweep(t: number): void {
    for (const [id, exp] of sessions) if (exp <= t) sessions.delete(id);
    for (const [k, ts] of attempts) {
      const fresh = ts.filter((x) => t - x < 60_000);
      if (fresh.length) attempts.set(k, fresh);
      else attempts.delete(k);
    }
  }

  function tokenOk(candidate: unknown): boolean {
    if (typeof candidate !== 'string') return false;
    return timingSafeEqual(sha(candidate), tokenHash);
  }

  function ipAllowed(ip: string | undefined): boolean {
    if (entries === 0 || !ip) return false;
    const a = normalize(ip);
    const v = isIP(a);
    if (!v) return false;
    return list.check(a, v === 4 ? 'ipv4' : 'ipv6');
  }

  function sessionFromCookie(cookie: string | undefined): string | null {
    if (!cookie) return null;
    for (const part of cookie.split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
    }
    return null;
  }

  return {
    enabled,
    cookieName: COOKIE,
    ipAllowed,
    login(ip, token) {
      const t = now();
      sweep(t);
      const key = clientKeyFor(ip);
      const ts = attempts.get(key) ?? [];
      if (ts.length >= limit) return { ok: false, reason: 'limited' };
      ts.push(t);
      attempts.set(key, ts);
      if (!enabled || !ipAllowed(ip) || !tokenOk(token)) return { ok: false, reason: 'denied' };
      const sessionId = randomBytes(32).toString('hex');
      sessions.set(sessionId, t + ttlSec * 1000);
      return { ok: true, sessionId, maxAgeSec: ttlSec };
    },
    hasAllowList: entries > 0,
    checkRequest(headers, ip) {
      return this.checkRequestDetailed(headers, ip) === 'ok';
    },
    checkRequestDetailed(headers, ip) {
      if (!enabled) return 'denied';
      const t = now();
      sweep(t);
      const id = sessionFromCookie(headers.cookie);
      if (id) {
        const exp = sessions.get(id);
        if (exp !== undefined && exp > t) return 'ok';
      }
      const auth = headers.authorization;
      if (auth && /^Bearer /i.test(auth)) {
        const key = ip === undefined ? null : clientKeyFor(ip);
        const ts = key === null ? [] : (attempts.get(key) ?? []);
        if (key !== null && ts.length >= limit) return 'limited';
        if (tokenOk(auth.slice(7).trim())) return 'ok';
        if (key !== null) { ts.push(t); attempts.set(key, ts); }
      }
      return 'denied';
    },
    logout(cookieHeader) {
      const id = sessionFromCookie(cookieHeader);
      if (id) sessions.delete(id);
    },
  };
}
