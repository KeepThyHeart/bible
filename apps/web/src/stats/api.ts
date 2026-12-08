import type { LoginResult, RangeQuery, Session, StatsApi } from './types';

/** Thrown by a data call when the session has ended (401); the app shows the sign-in view. */
export class UnauthorizedError extends Error {
  constructor() { super('Not signed in'); this.name = 'UnauthorizedError'; }
}

function qs(params: Record<string, string | boolean | undefined>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === false || v === '') continue;
    u.set(k, v === true ? '1' : v);
  }
  const s = u.toString();
  return s ? `?${s}` : '';
}

/** `BASE_URL` carries any BASE_PATH prefix the app is served under. */
export function defaultApiBase(): string {
  const b = (import.meta.env?.BASE_URL as string | undefined) ?? '/';
  return `${b.endsWith('/') ? b : `${b}/`}stats/api`;
}

export function createApi(base = defaultApiBase(), fetchFn: typeof fetch = (...a) => fetch(...a)): StatsApi {
  async function get<T>(path: string, params: Record<string, string | boolean | undefined> = {}): Promise<T> {
    const res = await fetchFn(`${base}/${path}${qs(params)}`, { credentials: 'same-origin', headers: { accept: 'application/json' } });
    if (res.status === 401) throw new UnauthorizedError();
    if (!res.ok) throw new Error(`Request failed (${res.status})`);
    return (await res.json()) as T;
  }
  const range = (q: RangeQuery) => ({ from: q.from, to: q.to, compare: q.compare });
  return {
    async session(): Promise<Session | null> {
      const res = await fetchFn(`${base}/session`, { credentials: 'same-origin', headers: { accept: 'application/json' } });
      if (res.status === 401) return null;
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      return (await res.json()) as Session;
    },
    async login(token: string): Promise<LoginResult> {
      try {
        const res = await fetchFn(`${base}/login`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ token }),
        });
        if (res.ok) return 'ok';
        if (res.status === 401) return 'failed';
        if (res.status === 429) return 'limited';
        return 'error';
      } catch {
        return 'error';
      }
    },
    async logout(): Promise<void> {
      await fetchFn(`${base}/logout`, { method: 'POST', credentials: 'same-origin' }).catch(() => undefined);
    },
    summary: (q) => get('summary', range(q)),
    geo: (q) => get('geo', { ...range(q), country: q.country, region: q.region }),
    breakdown: (q) => get('breakdown', { ...range(q), country: q.country }),
  };
}
