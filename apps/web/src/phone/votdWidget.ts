/**
 * Home-screen verse-of-the-day widget feed (task 0279, P5.1). Computes the next 14 days of verses in the preferred
 * Bible and hands them to the native `Widget` plugin, which picks today's entry by local date. Run on boot and when
 * the preferred Bible changes. A no-op outside the native app (plugin absent).
 */
import { truncateAtWordBoundary } from '@bible/core/browser';
import type { FireTime, NotificationContent, RuleSource } from '@bible/core/browser';
import { plainText, VOTD_SOURCE_ID } from '../modules/notifications/votdSource';

export const WIDGET_DAYS = 14;
export const WIDGET_TEXT_MAX = 400;

export interface WidgetVerse {
  /** Local date, `YYYY-MM-DD`. */
  date: string;
  ref: string;
  text: string;
  module: string;
}

export interface WidgetPlugin {
  setVerses(o: { verses: WidgetVerse[] }): Promise<void>;
  clear(): Promise<void>;
}

export interface VotdWidgetDeps {
  /** Core `VerseOfTheDayService.getToday`. */
  votd: { getToday(date?: Date): { book: number; chapter: number; verse: number } };
  /** `providers.bible.getVerseTexts`. */
  getVerseTexts(module: string, ids: number[]): Promise<{ verses: Record<string, { text: string; text_html?: string }> }>;
  /** The preferred Bible module. */
  module: string;
  /** Localized book name. */
  bookName(book: number): string;
  now?: () => Date;
  days?: number;
}

export function localDateString(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function capText(text: string, max = WIDGET_TEXT_MAX): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

/** The entries for `days` consecutive local days from today. Days without text are left out (the widget falls back). */
export async function buildWidgetVerses(deps: VotdWidgetDeps): Promise<WidgetVerse[]> {
  const start = deps.now ? deps.now() : new Date();
  const days = deps.days ?? WIDGET_DAYS;
  const picks: Array<{ date: string; book: number; chapter: number; verse: number; id: number }> = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 12);
    const v = deps.votd.getToday(d);
    picks.push({ date: localDateString(d), ...v, id: v.book * 1_000_000 + v.chapter * 1000 + v.verse });
  }
  const ids = [...new Set(picks.map((p) => p.id))];
  const res = await deps.getVerseTexts(deps.module, ids);
  const out: WidgetVerse[] = [];
  for (const p of picks) {
    const row = res.verses[String(p.id)];
    const text = plainText(row?.text || row?.text_html || '');
    if (!text) continue;
    out.push({
      date: p.date,
      ref: `${deps.bookName(p.book)} ${p.chapter}:${p.verse}`,
      text: capText(text),
      module: deps.module,
    });
  }
  return out;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  registerPlugin?: <T>(name: string) => T;
  isPluginAvailable?: (name: string) => boolean;
}

/** The native `Widget` plugin, or null outside the native app / in the neutral flavor. */
export function getWidgetPlugin(): WidgetPlugin | null {
  const c = (globalThis as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  if (!c?.isNativePlatform?.() || !c.registerPlugin) return null;
  if (c.isPluginAvailable && !c.isPluginAvailable('Widget')) return null;
  return c.registerPlugin<WidgetPlugin>('Widget');
}

/** Refreshes the widget feed. Returns the number of days sent (0 when there is no plugin or nothing to show). */
export async function syncVotdWidget(deps: VotdWidgetDeps, plugin: WidgetPlugin | null = getWidgetPlugin()): Promise<number> {
  if (!plugin) return 0;
  try {
    const verses = await buildWidgetVerses(deps);
    if (verses.length === 0) return 0;
    await plugin.setVerses({ verses });
    return verses.length;
  } catch (err) {
    console.warn('[VotdWidget] sync failed', err);
    return 0;
  }
}

export interface VotdFireDeps {
  votd: VotdWidgetDeps['votd'];
  getVerseTexts: VotdWidgetDeps['getVerseTexts'];
  /** The preferred Bible module, read at schedule time. */
  getModule(): string;
  bookName(book: number): string;
  t(key: string, params?: Record<string, unknown>): string;
  bodyMax?: number;
}

/**
 * `renderFire` for `createNativeReminders`: the verse of the day of the fire's own date (the source's `render` always
 * answers "today", which would put today's verse in all 14 scheduled notifications). Other sources fall through.
 */
export function createVotdFireRenderer(deps: VotdFireDeps): (source: RuleSource, fire: FireTime) => Promise<NotificationContent | null | undefined> {
  return async (source, fire) => {
    if (source.id !== VOTD_SOURCE_ID) return undefined;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fire.date);
    if (!m) return undefined;
    const v = deps.votd.getToday(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
    const id = v.book * 1_000_000 + v.chapter * 1000 + v.verse;
    const res = await deps.getVerseTexts(deps.getModule(), [id]);
    const row = res.verses[String(id)];
    const text = plainText(row?.text || row?.text_html || '');
    const ref = `${deps.bookName(v.book)} ${v.chapter}:${v.verse}`;
    return {
      title: deps.t('notifications.votd.title'),
      body: text ? deps.t('notifications.votd.body', { reference: ref, text: truncateAtWordBoundary(text, deps.bodyMax ?? 180).text }) : ref,
      tag: 'votd',
      target: { kind: 'verse', verseId: id },
    };
  };
}
