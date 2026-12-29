/**
 * The "listen on your phone" link: everything needed to play a reading, after the `#`, which a browser does not send
 * to the server. No account, name, device or enrollment id is in it. The web side treats it as untrusted: strict
 * parsing, one bad part rejects the whole link, a cap on passages, and nothing plays before a tap.
 *
 *   <base>/#/@listen/1/<translation>/<passages>[/<day>[/<plan>]]   (plan: the number of a stock plan in LINK_PLANS)
 *   passages: up to 30, packed in bytes and written as base64url (a busy day of a stock plan must fit a QR code):
 *     per passage a flags byte (1 verse, 2 end chapter, 4 end verse), then book, chapter and the fields the flags name.
 */
import { ReadingPlans } from '@bible/core/browser';
import type { AudioPassage } from './passageQueue';

export const LISTEN_LINK_VERSION = 1;
/** Room beyond the busiest stock day (15 passages) and well within a QR code (see the test over every stock day). */
export const LISTEN_LINK_MAX_PASSAGES = 30;
export const LISTEN_LINK_MAX_HASH = 500;
/** Stock plans by the short number the link carries. Append only: a number must keep its meaning. */
export const LINK_PLANS: readonly string[] = ['canonical-1y', 'ot-nt-1y', 'chronological-1y', 'mcheyne', 'nt-90', 'gospels-30', 'psalms-proverbs-31'];
export const LISTEN_LINK_PREFIX = '#/@listen/';

export interface ListenLink {
  translation: string;
  passages: AudioPassage[];
  /** The plan day, for the heading ("Day 12"). */
  day?: number;
  /** A stock plan id, for the heading; never a user's own plan name. */
  plan?: string;
}

const TRANSLATION = /^[A-Za-z0-9_-]{1,16}$/;
function validPassage(p: AudioPassage): boolean {
  const chapters = ReadingPlans.chapterCount(p.book);
  if (!Number.isInteger(p.book) || p.book < 1 || p.book > 66 || p.chapter < 1 || p.chapter > chapters) return false;
  if (p.verse !== undefined && (p.verse < 1 || p.verse > 176)) return false;
  if (p.endVerse !== undefined && (p.endVerse < 1 || p.endVerse > 176)) return false;
  if (p.endChapter !== undefined && (p.endChapter <= p.chapter || p.endChapter > chapters)) return false;
  if (p.endVerse !== undefined && p.endChapter === undefined && p.verse !== undefined && p.endVerse < p.verse) return false;
  return true;
}

function toBase64Url(bytes: number[]): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): number[] | null {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(s) || s.length % 4 === 1) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
    return [...bin].map(c => c.charCodeAt(0));
  } catch { return null; }
}

export function encodePassages(list: readonly AudioPassage[]): string {
  const out: number[] = [];
  for (const p of list) {
    const flags = (p.verse !== undefined ? 1 : 0) | (p.endChapter !== undefined && p.endChapter !== p.chapter ? 2 : 0) | (p.endVerse !== undefined ? 4 : 0);
    out.push(flags, p.book, p.chapter);
    if (flags & 1) out.push(p.verse!);
    if (flags & 2) out.push(p.endChapter!);
    if (flags & 4) out.push(p.endVerse!);
  }
  return toBase64Url(out);
}

/** Null when the text is not exactly a list of valid passages (nothing partly used). */
export function decodePassages(text: string): AudioPassage[] | null {
  const bytes = fromBase64Url(text);
  if (!bytes) return null;
  const list: AudioPassage[] = [];
  let i = 0;
  while (i < bytes.length) {
    const flags = bytes[i++];
    if (flags > 7 || i + 2 > bytes.length) return null;
    const p: AudioPassage = { book: bytes[i++], chapter: bytes[i++] };
    const need = (flags & 1 ? 1 : 0) + (flags & 2 ? 1 : 0) + (flags & 4 ? 1 : 0);
    if (i + need > bytes.length) return null;
    if (flags & 1) p.verse = bytes[i++];
    if (flags & 2) p.endChapter = bytes[i++];
    if (flags & 4) p.endVerse = bytes[i++];
    if (!validPassage(p)) return null;
    list.push(p);
    if (list.length > LISTEN_LINK_MAX_PASSAGES) return null;
  }
  return list.length > 0 ? list : null;
}


/** Strict parse of a location hash (with or without the leading `#`). Null: not a valid link; nothing is partly used. */
export function parseListenLink(hash: string): ListenLink | null {
  if (typeof hash !== 'string' || hash.length > LISTEN_LINK_MAX_HASH) return null;
  const h = hash.startsWith('#') ? hash : `#${hash}`;
  if (!h.startsWith(LISTEN_LINK_PREFIX)) return null;
  const parts = h.slice(LISTEN_LINK_PREFIX.length).split('/');
  if (parts.length < 3 || parts.length > 5) return null;
  if (parts[0] !== String(LISTEN_LINK_VERSION)) return null;
  const translation = parts[1];
  if (!TRANSLATION.test(translation)) return null;
  const passages = decodePassages(parts[2]);
  if (!passages) return null;
  const link: ListenLink = { translation, passages };
  if (parts[3] !== undefined) {
    if (!/^\d{1,4}$/.test(parts[3])) return null;
    const day = Number(parts[3]);
    if (day < 1) return null;
    link.day = day;
  }
  if (parts[4] !== undefined) {
    if (!/^\d{1,2}$/.test(parts[4])) return null;
    const id = LINK_PLANS[Number(parts[4]) - 1];
    if (!id || !ReadingPlans.stockPlanIds().includes(id)) return null;
    link.plan = id;
  }
  return link;
}

/** The full address for a base such as `https://bible.example.org/` (the path is kept; any query or hash is dropped). */
export function formatListenLink(base: string, link: ListenLink): string {
  const u = new URL(base);
  u.search = '';
  u.hash = '';
  const path = u.pathname.endsWith('/') ? u.pathname : `${u.pathname}/`;
  const tail = [LISTEN_LINK_VERSION, link.translation, encodePassages(link.passages.slice(0, LISTEN_LINK_MAX_PASSAGES))];
  if (link.day !== undefined) tail.push(String(link.day));
  const planNo = link.plan ? LINK_PLANS.indexOf(link.plan) + 1 : 0;
  if (link.day !== undefined && planNo > 0) tail.push(String(planNo));
  return `${u.origin}${path}${LISTEN_LINK_PREFIX}${tail.join('/')}`;
}
