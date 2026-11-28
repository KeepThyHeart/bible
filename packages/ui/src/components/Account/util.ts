/** Small helpers shared by the Account components. No storage, no fetch, no i18n library. */

/** Replaces `{name}` placeholders; unknown placeholders stay as written. */
export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${i === 0 ? v : v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

/** A server-supplied link is only rendered as one when it is https:, or http: on a loopback host (R2 L4). */
export function safeLinkUrl(url: string | undefined | null): string | undefined {
  if (!url) return undefined;
  let u: URL;
  try { u = new URL(url); } catch { return undefined; }
  if (u.protocol === 'https:') return u.href;
  if (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return u.href;
  return undefined;
}

/** Same rule as Sync.USERNAME_RE / normaliseUsername in @bible/core (kept local so this package has no runtime dependency on core). */
export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;
/** NFKC, trim, lower-case; null when it does not match USERNAME_RE. */
export function normaliseUsername(v: string): string | null {
  const n = v.normalize('NFKC').trim().toLowerCase();
  return USERNAME_RE.test(n) ? n : null;
}
