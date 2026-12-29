/**
 * The "listen on your phone" link: everything needed to play a reading, after the `#`, which a browser does not send
 * to the server. No account, name, device or enrollment id is in it. The web side treats it as untrusted: strict
 * parsing, one bad part rejects the whole link, a cap on passages, and nothing plays before a tap.
 *
 *   <base>/#/@listen/1/<translation>/<passages>[/<day>[/<plan>]]
 *   passages: up to 12 joined by "," : book.chapter[.verse[.endChapter[.endVerse]]] (empty fields allowed: 18.1.1..12)
 */
import { ReadingPlans } from '@bible/core/browser';
import type { AudioPassage } from './passageQueue';

export const LISTEN_LINK_VERSION = 1;
export const LISTEN_LINK_MAX_PASSAGES = 12;
export const LISTEN_LINK_MAX_HASH = 400;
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
const PLAN = /^[a-z0-9-]{1,40}$/;
const ITEM = /^(\d{1,2})\.(\d{1,3})(?:\.(\d{0,3})(?:\.(\d{0,3})(?:\.(\d{0,3}))?)?)?$/;

function num(s: string | undefined): number | undefined {
  return s === undefined || s === '' ? undefined : Number(s);
}

export function passageToken(p: AudioPassage): string {
  const f = [p.book, p.chapter, p.verse, p.endChapter, p.endVerse];
  let n = f.length;
  while (n > 2 && f[n - 1] === undefined) n--;
  return f.slice(0, n).map(x => (x === undefined ? '' : String(x))).join('.');
}

function parsePassage(item: string): AudioPassage | null {
  const m = ITEM.exec(item);
  if (!m) return null;
  const book = Number(m[1]); const chapter = Number(m[2]);
  const verse = num(m[3]); const endChapter = num(m[4]); const endVerse = num(m[5]);
  const chapters = ReadingPlans.chapterCount(book);
  if (book < 1 || book > 66 || chapter < 1 || chapter > chapters) return null;
  if (verse !== undefined && (verse < 1 || verse > 176)) return null;
  if (endVerse !== undefined && (endVerse < 1 || endVerse > 176)) return null;
  if (endChapter !== undefined && (endChapter < chapter || endChapter > chapters)) return null;
  if (endVerse !== undefined && (endChapter === undefined || endChapter === chapter) && verse !== undefined && endVerse < verse) return null;
  const p: AudioPassage = { book, chapter };
  if (verse !== undefined) p.verse = verse;
  if (endChapter !== undefined && endChapter !== chapter) p.endChapter = endChapter;
  if (endVerse !== undefined) p.endVerse = endVerse;
  return p;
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
  const items = parts[2].split(',');
  if (items.length < 1 || items.length > LISTEN_LINK_MAX_PASSAGES) return null;
  const passages: AudioPassage[] = [];
  for (const it of items) {
    const p = parsePassage(it);
    if (!p) return null;
    passages.push(p);
  }
  const link: ListenLink = { translation, passages };
  if (parts[3] !== undefined) {
    if (!/^\d{1,4}$/.test(parts[3])) return null;
    const day = Number(parts[3]);
    if (day < 1) return null;
    link.day = day;
  }
  if (parts[4] !== undefined) {
    if (!PLAN.test(parts[4]) || !ReadingPlans.stockPlanIds().includes(parts[4])) return null;
    link.plan = parts[4];
  }
  return link;
}

/** The full address for a base such as `https://bible.example.org/` (the path is kept; any query or hash is dropped). */
export function formatListenLink(base: string, link: ListenLink): string {
  const u = new URL(base);
  u.search = '';
  u.hash = '';
  const path = u.pathname.endsWith('/') ? u.pathname : `${u.pathname}/`;
  const tail = [LISTEN_LINK_VERSION, link.translation, link.passages.slice(0, LISTEN_LINK_MAX_PASSAGES).map(passageToken).join(',')];
  if (link.day !== undefined) tail.push(String(link.day));
  if (link.day !== undefined && link.plan) tail.push(link.plan);
  return `${u.origin}${path}${LISTEN_LINK_PREFIX}${tail.join('/')}`;
}
