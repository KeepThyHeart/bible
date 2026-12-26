/**
 * What the Start practicing card remembers (task 0287): how long, Auto or Custom, and Custom's three
 * choices. Pure; stored as one JSON value in `memory_setting`.
 *
 * `memory_setting` syncs between devices but list ids are local, so lists are stored by NAME (as the
 * last-add list is): matched ignoring case, unknown names ignored, and when none is left, all lists.
 */

import type { Rung } from './types';

export const PRACTICE_MINUTES = [5, 10, 15, 20, 30] as const;
export const DEFAULT_PRACTICE_MINUTES = 10;

/** The activities Custom can pick (recite joins them on the host when speech is ready). */
export const PRACTICE_ACTIVITIES: readonly Rung[] = ['ordering', 'refmatch', 'blanks', 'firstletters', 'refprovide'];

export type VerseMix = 'both' | 'review' | 'new';

export interface PracticeSettings {
  minutes: number;
  mode: 'auto' | 'custom';
  /** Custom: which verses. */
  verses: VerseMix;
  /** Custom: checked activities (may include 'recite'). Empty: Start is disabled. */
  activities: Rung[];
  /** Custom: checked list names. `null`: all lists. Empty: none checked, Start is disabled. */
  lists: string[] | null;
}

export const DEFAULT_PRACTICE_SETTINGS: PracticeSettings = {
  minutes: DEFAULT_PRACTICE_MINUTES,
  mode: 'auto',
  verses: 'both',
  activities: [...PRACTICE_ACTIVITIES],
  lists: null,
};

export const SETTING_PRACTICE = 'practiceSettings';

const ALL_RUNGS: readonly Rung[] = [...PRACTICE_ACTIVITIES, 'recite'];

/** Reads a stored value (or a request body) into valid settings; anything unreadable falls back to the default. */
export function normalizePracticeSettings(raw: unknown): PracticeSettings {
  const d = DEFAULT_PRACTICE_SETTINGS;
  if (!raw || typeof raw !== 'object') return { ...d, activities: [...d.activities] };
  const r = raw as Record<string, unknown>;
  const minutes = typeof r.minutes === 'number' && (PRACTICE_MINUTES as readonly number[]).includes(r.minutes) ? r.minutes : d.minutes;
  const mode = r.mode === 'custom' ? 'custom' : 'auto';
  const verses: VerseMix = r.verses === 'review' || r.verses === 'new' ? r.verses : 'both';
  const activities = Array.isArray(r.activities)
    ? ALL_RUNGS.filter((rung) => (r.activities as unknown[]).includes(rung))
    : [...d.activities];
  let lists: string[] | null = null;
  if (Array.isArray(r.lists)) {
    lists = (r.lists as unknown[]).filter((x): x is string => typeof x === 'string');
  }
  return { minutes, mode, verses, activities, lists };
}

export function parsePracticeSettings(json: string | undefined): PracticeSettings {
  if (!json) return normalizePracticeSettings(null);
  try {
    return normalizePracticeSettings(JSON.parse(json));
  } catch {
    return normalizePracticeSettings(null);
  }
}

const fold = (s: string): string => s.trim().toLowerCase();

/**
 * The list ids Custom practices. `null`, or no stored name left that exists: every list that is not paused
 * (every list when all are paused). Otherwise the lists matching a stored name, ignoring case; a paused
 * list is practiced when it is named. An empty array means none checked.
 */
export function resolvePracticeLists(
  settings: Pick<PracticeSettings, 'lists'>,
  lists: ReadonlyArray<{ id: number; name: string; pausedAt?: number | null }>,
): Set<number> {
  const active = lists.filter((l) => l.pausedAt == null);
  const base = new Set((active.length > 0 ? active : lists).map((l) => l.id));
  if (settings.lists === null) return base;
  if (settings.lists.length === 0) return new Set();
  const names = new Set(settings.lists.map(fold));
  const hit = lists.filter((l) => names.has(fold(l.name))).map((l) => l.id);
  return hit.length > 0 ? new Set(hit) : base;
}

/** The stored names after a list was renamed. */
export function renameInPracticeSettings(settings: PracticeSettings, from: string, to: string): PracticeSettings {
  if (!settings.lists) return settings;
  const f = fold(from);
  return { ...settings, lists: settings.lists.map((n) => (fold(n) === f ? to : n)) };
}

/** True when Custom cannot start: no activity or no list checked. */
export function practiceBlocked(settings: PracticeSettings): 'activities' | 'lists' | null {
  if (settings.mode !== 'custom') return null;
  if (settings.activities.length === 0) return 'activities';
  if (settings.lists !== null && settings.lists.length === 0) return 'lists';
  return null;
}
