/**
 * The address the "Listen on your phone" code points at, and the link itself. Pure; no network request is made.
 * The base is a web app address: the saved `readingPlanListenWebUrl`, else the accounts server address (the sync API
 * is served by the web app), else none.
 */
import { ReadingPlans } from '@bible/core/browser';
import { formatListenLink, LISTEN_LINK_MAX_PASSAGES, type ListenLink } from '@bible/audio';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const MAX_URL_LENGTH = 300;

/** https only (http only for loopback), no credentials, no query, no hash. '' means none. Null: not valid. */
export function normalizeListenWebUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text === '') return '';
  if (text.length > MAX_URL_LENGTH) return null;
  let u: URL;
  try { u = new URL(text); } catch { return null; }
  if (u.username !== '' || u.password !== '') return null;
  if (u.search !== '' || u.hash !== '' || text.includes('?') || text.includes('#')) return null;
  if (u.protocol === 'http:') {
    if (!LOOPBACK_HOSTS.has(u.hostname)) return null;
  } else if (u.protocol !== 'https:') {
    return null;
  }
  if (u.hostname === '') return null;
  return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
}

export function isLoopbackUrl(url: string): boolean {
  try { return LOOPBACK_HOSTS.has(new URL(url).hostname); } catch { return false; }
}

/** The saved address if valid, else the accounts server address if valid, else null. */
export function resolveListenBase(saved: string, accountsServerUrl: string | null | undefined): string | null {
  for (const candidate of [saved, accountsServerUrl ?? '']) {
    const n = normalizeListenWebUrl(candidate);
    if (n) return n;
  }
  return null;
}

/** The stock plan id of a plan key ("stock:ot-in-a-year@2" -> "ot-in-a-year"), or undefined for a user plan. */
export function stockPlanId(planKey: string): string | undefined {
  if (!planKey.startsWith('stock:')) return undefined;
  const id = planKey.slice('stock:'.length).split('@')[0];
  return ReadingPlans.stockPlanIds().includes(id) ? id : undefined;
}

/** The link for today's unread readings of a plan; null when there is nothing to play. */
export function buildListenLink(base: string, view: ReadingPlans.TodayView, translation: string): string | null {
  const items = ReadingPlans.listenItemsFor(view);
  const passages = items.flatMap((i) => i.passages).slice(0, LISTEN_LINK_MAX_PASSAGES);
  if (passages.length === 0) return null;
  const link: ListenLink = { translation, passages, day: items[0].day };
  const plan = stockPlanId(view.planKey);
  if (plan) link.plan = plan;
  return formatListenLink(base, link);
}
