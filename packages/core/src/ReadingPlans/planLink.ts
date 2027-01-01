/**
 * Reading plan links: open a plan at a day on another device, with no account. The web app's route
 * (`#/@plans/<route>`) is in the URL hash, so a server never receives it. Short enough for a QR code.
 *
 * - Stock plan: `s/<id>/<version>/<day>/<schedule>[/<today>]`. The plan ships with the app, so the id is enough.
 * - Any other plan: `c/<base64url>`: as many whole days as fit, packed (see `encodeCustom`).
 *
 * `schedule` is `x` (flexible: nothing is ever behind) or `f` and the reading days as two hex digits
 * (bit 0 = Sunday). `today` is the day a fixed schedule is on, when it is not `day` (the reader is behind or ahead).
 *
 * Links come from outside: `parsePlanRoute` checks everything and returns null for anything malformed.
 */
import type { Enrollment, Pacing, PlanDefinition, Reading, Weekday } from './types';
import { ALL_WEEKDAYS } from './types';
import { MAX_PLAN_DAYS } from './builder';
import { STOCK_PREFIX, getStockPlan } from './stock';
import { chapterCount, isWholeChapters, splitVid, versesInChapter, vid } from './versification';

/** The web app's deep-link segment for reading plans. */
export const PLAN_LINK_SEGMENT = 'plans';
/** Never more than this many days of a custom plan in one link. */
export const PLAN_LINK_MAX_DAYS = 14;
/** What the app's QR encoder holds (version 10, level M, byte mode). */
export const PLAN_LINK_MAX_BYTES = 213;
const MAX_NAME_BYTES = 24;
const MAX_READINGS = 50;
const FORMAT = 1;

export interface PlanLinkSchedule {
  pacing: Pacing;
  readingDays: Weekday[];
  /** The next day to read. */
  day: number;
  /** The plan day a fixed schedule is on today. Equals `day` when on schedule, or for a flexible plan. */
  today: number;
}

export interface StockPlanLink extends PlanLinkSchedule {
  kind: 'stock';
  /** Stock id without the prefix. */
  id: string;
  version: number;
}

export interface CustomPlanLink extends PlanLinkSchedule {
  kind: 'custom';
  /** 8 hex digits, the same for every link made from one followed plan, so a later link adds to it. */
  id: string;
  /** Possibly cut short. */
  name: string;
  /** Days in the whole plan. */
  dayCount: number;
  /** Plan day of `days[0]`. */
  firstDay: number;
  days: Reading[][];
}

export type PlanLink = StockPlanLink | CustomPlanLink;

export interface PlanLinkResult {
  url: string;
  link: PlanLink;
  /** Last plan day the link covers (the plan's last day for a stock plan). */
  lastDay: number;
}

// ---- small encoders ------------------------------------------------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function toBase64Url(bytes: readonly number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const chars = Math.min(4, bytes.length - i + 1);
    for (let j = 0; j < chars; j++) out += B64[(n >> (18 - 6 * j)) & 63];
  }
  return out;
}

function fromBase64Url(text: string): number[] | null {
  if (text.length % 4 === 1) return null;
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const ch of text) {
    const v = B64.indexOf(ch);
    if (v < 0) return null;
    acc = ((acc << 6) | v) & 0xffff;
    bits += 6;
    if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); }
  }
  return out;
}

/** FNV-1a, 32 bits. */
function hash32(values: Iterable<number>): number {
  let h = 0x811c9dc5;
  for (const v of values) h = Math.imul(h ^ v, 0x01000193) >>> 0;
  return h;
}

function checksum(bytes: readonly number[]): [number, number] {
  const h = hash32(bytes);
  return [(h >>> 8) & 255, h & 255];
}

const utf8 = (text: string): number[] => [...new TextEncoder().encode(text)];

/** At most `max` UTF-8 bytes of `text`, never cutting a character; an ellipsis marks a cut. */
function clipName(text: string, max: number): number[] {
  const whole = utf8(text);
  if (whole.length <= max) return whole;
  const ellipsis = utf8('…');
  const out: number[] = [];
  for (const ch of text) {
    const b = utf8(ch);
    if (out.length + b.length + ellipsis.length > max) break;
    out.push(...b);
  }
  return [...out, ...ellipsis];
}

function weekdayMask(days: readonly Weekday[]): number {
  const mask = days.reduce<number>((m, d) => m | (1 << d), 0) & 127;
  return mask || 127;
}

const maskWeekdays = (mask: number): Weekday[] => ALL_WEEKDAYS.filter((d) => mask & (1 << d));

// ---- custom plans --------------------------------------------------------------------------------

/** 3 bytes for whole chapters (book with the high bit set, chapter, extra chapters), else 5 (…, first and last verse). */
function readingBytes(r: Reading): number[] {
  const a = splitVid(r.start);
  const z = splitVid(r.end);
  const span = z.chapter - a.chapter;
  return isWholeChapters(r) ? [a.book | 128, a.chapter, span] : [a.book, a.chapter, span, a.verse, z.verse];
}

/** The id of a followed plan in custom links: stable for that enrollment. */
export function planLinkId(enrollmentId: string): string {
  return hash32(utf8(enrollmentId)).toString(16).padStart(8, '0');
}

/**
 * Bytes: format, id (4), schedule (bit 7 fixed, bits 0-6 reading days), name length and name, plan length (2),
 * first day (2), today's day (2), number of days, then per day its reading count and readings; checksum (2).
 */
function encodeCustom(link: CustomPlanLink): string {
  const u16 = (n: number): number[] => [(n >> 8) & 255, n & 255];
  const name = clipName(link.name, MAX_NAME_BYTES);
  const bytes = [
    FORMAT,
    ...[0, 2, 4, 6].map((i) => parseInt(link.id.slice(i, i + 2), 16)),
    (link.pacing === 'fixed' ? 128 : 0) | weekdayMask(link.readingDays),
    name.length, ...name,
    ...u16(link.dayCount), ...u16(link.firstDay), ...u16(link.today),
    link.days.length,
    ...link.days.flatMap((d) => [d.length, ...d.flatMap(readingBytes)]),
  ];
  return toBase64Url([...bytes, ...checksum(bytes)]);
}

function decodeCustom(text: string): CustomPlanLink | null {
  const all = fromBase64Url(text);
  if (!all || all.length < 16) return null;
  const bytes = all.slice(0, -2);
  const [c1, c2] = checksum(bytes);
  if (all[all.length - 2] !== c1 || all[all.length - 1] !== c2) return null;
  let at = 0;
  let short = false;
  const u8 = (): number => {
    if (at >= bytes.length) { short = true; return 0; }
    return bytes[at++];
  };
  const u16 = (): number => u8() * 256 + u8();
  if (u8() !== FORMAT) return null;
  const id = [u8(), u8(), u8(), u8()].map((b) => b.toString(16).padStart(2, '0')).join('');
  const schedule = u8();
  const nameLength = u8();
  if (nameLength > MAX_NAME_BYTES) return null;
  const nameBytes = Array.from({ length: nameLength }, u8);
  let name: string;
  try { name = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(nameBytes)); } catch { return null; }
  const dayCount = u16();
  const firstDay = u16();
  const today = u16();
  const n = u8();
  if (short || (schedule & 127) === 0 || n < 1 || n > PLAN_LINK_MAX_DAYS) return null;
  if (dayCount < 1 || dayCount > MAX_PLAN_DAYS || firstDay < 1 || firstDay + n - 1 > dayCount || today < 1 || today > dayCount) return null;
  const days: Reading[][] = [];
  for (let i = 0; i < n; i++) {
    const count = u8();
    if (short || count < 1 || count > MAX_READINGS) return null;
    const readings: Reading[] = [];
    for (let j = 0; j < count; j++) {
      const head = u8();
      const book = head & 127;
      const chapter = u8();
      const last = chapter + u8();
      if (book < 1 || book > 66 || chapter < 1 || last > chapterCount(book)) return null;
      const whole = (head & 128) !== 0;
      const from = whole ? 1 : u8();
      const to = whole ? versesInChapter(book, last) : u8();
      if (short || from < 1 || from > versesInChapter(book, chapter) || to < 1 || to > versesInChapter(book, last)) return null;
      if (last === chapter && to < from) return null;
      readings.push({ start: vid(book, chapter, from), end: vid(book, last, to) });
    }
    days.push(readings);
  }
  if (at !== bytes.length) return null;
  return {
    kind: 'custom', id, name, dayCount, firstDay, days, day: firstDay, today,
    pacing: schedule & 128 ? 'fixed' : 'flexible', readingDays: maskWeekdays(schedule & 127),
  };
}

// ---- routes -------------------------------------------------------------------------------------

/** The app route of a link (what follows `#/@plans/`). Only URL-safe characters. */
export function formatPlanRoute(link: PlanLink): string {
  if (link.kind === 'custom') return `c/${encodeCustom(link)}`;
  const schedule = link.pacing === 'fixed' ? `f${weekdayMask(link.readingDays).toString(16).padStart(2, '0')}` : 'x';
  const today = link.pacing === 'fixed' && link.today !== link.day ? `/${link.today}` : '';
  return `s/${link.id}/${link.version}/${link.day}/${schedule}${today}`;
}

/**
 * Read a route. Null for anything that is not a well-formed link. A stock link is not checked against the
 * plans this app ships (see `resolveStockLink`): an unknown one deserves its own message.
 */
export function parsePlanRoute(route: string): PlanLink | null {
  const custom = /^c\/([A-Za-z0-9_-]{1,400})$/.exec(route);
  if (custom) return decodeCustom(custom[1]);
  const m = /^s\/([a-z0-9][a-z0-9-]{0,40})\/(\d{1,4})\/(\d{1,4})\/(?:x|f([0-9a-f]{2}))(?:\/(\d{1,4}))?$/.exec(route);
  if (!m) return null;
  const mask = m[4] === undefined ? 127 : parseInt(m[4], 16);
  const day = Number(m[3]);
  const fixed = m[4] !== undefined;
  const today = fixed && m[5] !== undefined ? Number(m[5]) : day;
  if (mask < 1 || mask > 127 || Number(m[2]) < 1 || day < 1 || today < 1) return null;
  return { kind: 'stock', id: m[1], version: Number(m[2]), day, today, pacing: fixed ? 'fixed' : 'flexible', readingDays: maskWeekdays(mask) };
}

/** The shipped plan a stock link names, or null when this app has no such plan, version or day. */
export function resolveStockLink(link: StockPlanLink): PlanDefinition | null {
  const plan = getStockPlan(`${STOCK_PREFIX}${link.id}`);
  return plan && plan.version === link.version && Math.max(link.day, link.today) <= plan.days.length ? plan : null;
}

// ---- making a link ------------------------------------------------------------------------------

/**
 * A link that opens `plan` at `day`. A stock plan goes by id; any other (or an older version of a stock plan,
 * which the web app no longer ships) carries its days from `day` on, as many as keep the whole URL within
 * `maxBytes`. Null when not even one day fits.
 */
export function buildPlanLink(options: {
  /** The web app's address, e.g. `https://bible.example.org`. */
  base: string;
  plan: PlanDefinition;
  enrollment: Pick<Enrollment, 'id' | 'planKey' | 'pacing' | 'readingDays'>;
  name: string;
  day: number;
  today: number;
  maxBytes?: number;
}): PlanLinkResult | null {
  const { plan, enrollment, name, maxBytes = PLAN_LINK_MAX_BYTES } = options;
  const clamp = (n: number): number => Math.min(plan.days.length, Math.max(1, Math.floor(n)));
  const day = clamp(options.day);
  const schedule: PlanLinkSchedule = {
    pacing: enrollment.pacing, readingDays: enrollment.readingDays, day, today: enrollment.pacing === 'fixed' ? clamp(options.today) : day,
  };
  const prefix = `${options.base.replace(/\/+$/, '')}/#/@${PLAN_LINK_SEGMENT}/`;
  const fits = (url: string): boolean => utf8(url).length <= maxBytes;

  const key = enrollment.planKey.replace(/@\d+$/, '');
  if (key.startsWith(STOCK_PREFIX)) {
    const link: StockPlanLink = { kind: 'stock', id: key.slice(STOCK_PREFIX.length), version: plan.version, ...schedule };
    const url = prefix + formatPlanRoute(link);
    if (resolveStockLink(link) && fits(url)) return { url, link, lastDay: plan.days.length };
  }

  let best: PlanLinkResult | null = null;
  const last = Math.min(plan.days.length, day + PLAN_LINK_MAX_DAYS - 1);
  for (let end = day; end <= last; end++) {
    const days = plan.days.slice(day - 1, end).map((d) => d.readings.map(({ start, end: to }) => ({ start, end: to })));
    if (days[days.length - 1].length > MAX_READINGS || days[days.length - 1].length === 0) break;
    const link: CustomPlanLink = {
      kind: 'custom', id: planLinkId(enrollment.id), name, dayCount: plan.days.length, firstDay: day, days, ...schedule,
    };
    const url = prefix + formatPlanRoute(link);
    if (!fits(url)) break;
    best = { url, link, lastDay: end };
  }
  return best;
}
