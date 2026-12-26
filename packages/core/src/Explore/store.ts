/**
 * Explore progress in `user_data_item` (owner `app:explore`), spec section 7.
 *
 * | collection | key | value |
 * |---|---|---|
 * | `activities` | `badge/section/activity_key` | `{ at, version }` |
 * | `sections` | `badge/section` | `{ at, version }` |
 * | `awards` | `badge/level` | `{ at, version, sections, score, questions, pass }` |
 * | `badges` | `badge` | `{ on, at }`: the last Work on this or Stop |
 * | `settings` | `current` | `{ bible }` |
 *
 * First finish wins: an existing activity, section or award row is never overwritten (the
 * collection is re-read just before a write, so a row another device synced in is respected).
 * One row per thing done, so devices add up. Every write goes out at once. Malformed rows are ignored.
 * "Working on" is not stored; see `workingOn.ts`.
 */
import { UserDataItem, appOwner } from '../Data/Models/User/UserDataItem';
import type { IUserDataRepository } from '../Data/Repositories/IUserDataRepository';
import { activityKey, awardKey, emptyProgress, isKnownKind, sectionKey } from './types';
import type { AwardRow, BadgeFlagRow, ExploreProgress, ExploreSettings, FinishRow, LevelNo, SectionDef } from './types';

export const EXPLORE_OWNER = appOwner('explore');
export const COLLECTION_ACTIVITIES = 'activities';
export const COLLECTION_SECTIONS = 'sections';
export const COLLECTION_AWARDS = 'awards';
export const COLLECTION_BADGES = 'badges';
export const COLLECTION_SETTINGS = 'settings';
const SETTINGS_KEY = 'current';

export interface ExploreRow { collection: string; key: string; value: unknown }

/** The user-data store narrowed to the Explore owner. Async so it can cross IPC. */
export interface ExploreRecordPort {
  list(collection: string): Promise<Array<{ key: string; value: unknown }>>;
  put(rows: ExploreRow[]): Promise<void>;
}

// ---------- parsing ----------

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const validAt = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && !Number.isNaN(Date.parse(v));
const nonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
/** An id piece: non-empty, no '/'. */
const piece = (s: string) => s.length > 0;

export function parseFinishRow(v: unknown): FinishRow | null {
  if (!isObj(v) || !validAt(v.at)) return null;
  return { at: v.at, version: typeof v.version === 'number' && Number.isFinite(v.version) ? v.version : 0 };
}

export function parseAwardRow(v: unknown): AwardRow | null {
  const f = parseFinishRow(v);
  if (!f || !isObj(v)) return null;
  const { sections, score, questions, pass } = v;
  if (!Array.isArray(sections) || !sections.every((s) => typeof s === 'string')) return null;
  if (!nonNegInt(score) || !nonNegInt(questions) || !nonNegInt(pass) || questions < 1 || score > questions) return null;
  return { ...f, sections: sections as string[], score, questions, pass };
}

export function parseBadgeFlag(v: unknown): BadgeFlagRow | null {
  if (!isObj(v) || typeof v.on !== 'boolean' || !validAt(v.at)) return null;
  return { on: v.on, at: v.at };
}

export function parseSettings(v: unknown): ExploreSettings {
  return isObj(v) && typeof v.bible === 'string' && v.bible ? { bible: v.bible } : {};
}

/** `a/b/c` pieces, or null unless exactly `n` non-empty pieces. */
function pieces(key: string, n: number): string[] | null {
  const p = key.split('/');
  return p.length === n && p.every(piece) ? p : null;
}

function isLevelKey(s: string): boolean {
  return /^[1-3]$/.test(s);
}

/** Validate raw rows of the four progress collections. */
export function parseProgress(raw: {
  activities?: Array<{ key: string; value: unknown }>;
  sections?: Array<{ key: string; value: unknown }>;
  awards?: Array<{ key: string; value: unknown }>;
  badges?: Array<{ key: string; value: unknown }>;
}): ExploreProgress {
  const out = emptyProgress();
  for (const r of raw.activities ?? []) {
    const f = pieces(r.key, 3) && parseFinishRow(r.value);
    if (f) out.activities.set(r.key, f);
  }
  for (const r of raw.sections ?? []) {
    const f = pieces(r.key, 2) && parseFinishRow(r.value);
    if (f) out.sections.set(r.key, f);
  }
  for (const r of raw.awards ?? []) {
    const p = pieces(r.key, 2);
    const a = p && isLevelKey(p[1]!) ? parseAwardRow(r.value) : null;
    if (a) out.awards.set(r.key, a);
  }
  for (const r of raw.badges ?? []) {
    const f = pieces(r.key, 1) && parseBadgeFlag(r.value);
    if (f) out.badges.set(r.key, f);
  }
  return out;
}

// ---------- the store ----------

export class ExploreProgressStore {
  constructor(private readonly port: ExploreRecordPort, private readonly now: () => string = () => new Date().toISOString()) {}

  async load(): Promise<ExploreProgress> {
    const [activities, sections, awards, badges] = await Promise.all([
      this.port.list(COLLECTION_ACTIVITIES), this.port.list(COLLECTION_SECTIONS),
      this.port.list(COLLECTION_AWARDS), this.port.list(COLLECTION_BADGES),
    ]);
    return parseProgress({ activities, sections, awards, badges });
  }

  async loadSettings(): Promise<ExploreSettings> {
    const rows = await this.port.list(COLLECTION_SETTINGS);
    return parseSettings(rows.find((r) => r.key === SETTINGS_KEY)?.value);
  }

  async saveSettings(s: ExploreSettings): Promise<void> {
    await this.port.put([{ collection: COLLECTION_SETTINGS, key: SETTINGS_KEY, value: parseSettings(s) }]);
  }

  /** Work on this (`on`) or Stop. Last write wins. Deletes nothing. */
  async setBadgeOn(badge: string, on: boolean, at: string = this.now()): Promise<void> {
    await this.port.put([{ collection: COLLECTION_BADGES, key: badge, value: { on, at } satisfies BadgeFlagRow }]);
  }

  /** Writes the section row (unless one exists): a section finished by the activities playable in the version in use. */
  async finishSection(badge: string, section: string, version: number, at: string = this.now()): Promise<boolean> {
    const sKey = sectionKey(badge, section);
    if ((await this.port.list(COLLECTION_SECTIONS)).some((r) => r.key === sKey && parseFinishRow(r.value))) return false;
    await this.port.put([{ collection: COLLECTION_SECTIONS, key: sKey, value: { at, version } satisfies FinishRow }]);
    return true;
  }

  /**
   * An activity was finished. Writes the activity row unless one exists, and when this was the
   * last playable activity of the section, the section row unless one exists. Written at once.
   * Returns what was newly written.
   */
  async finishActivity(
    badge: string, section: SectionDef, activity: string, version: number, at: string = this.now(),
  ): Promise<{ activity: boolean; section: boolean }> {
    const rows: ExploreRow[] = [];
    const value: FinishRow = { at, version };
    const fresh = await this.port.list(COLLECTION_ACTIVITIES);
    const have = new Set(fresh.filter((r) => pieces(r.key, 3) && parseFinishRow(r.value)).map((r) => r.key));
    const wrote = { activity: false, section: false };
    const aKey = activityKey(badge, section.key, activity);
    if (!have.has(aKey)) {
      rows.push({ collection: COLLECTION_ACTIVITIES, key: aKey, value });
      have.add(aKey);
      wrote.activity = true;
    }
    const playable = [...new Set(section.activities.filter((a) => isKnownKind(a.kind)).map((a) => a.key))];
    if (playable.length && playable.every((k) => have.has(activityKey(badge, section.key, k)))) {
      const sKey = sectionKey(badge, section.key);
      const existing = (await this.port.list(COLLECTION_SECTIONS)).some((r) => r.key === sKey && parseFinishRow(r.value));
      if (!existing) {
        rows.push({ collection: COLLECTION_SECTIONS, key: sKey, value });
        wrote.section = true;
      }
    }
    if (rows.length) await this.port.put(rows);
    return wrote;
  }

  /** Store an award unless that level already has one. Returns whether it was written. */
  async addAward(badge: string, level: LevelNo, row: AwardRow): Promise<boolean> {
    const key = awardKey(badge, level);
    const clean = parseAwardRow(row);
    if (!clean) throw new Error('Invalid award row');
    if ((await this.port.list(COLLECTION_AWARDS)).some((r) => r.key === key && parseAwardRow(r.value))) return false;
    await this.port.put([{ collection: COLLECTION_AWARDS, key, value: clean }]);
    return true;
  }
}

/** A port over a synchronous `IUserDataRepository` (web `getUserData().items`, desktop main process). */
export function exploreRecordPort(repo: IUserDataRepository): ExploreRecordPort {
  return {
    async list(collection) {
      return repo.list(EXPLORE_OWNER, collection).map((i) => {
        let value: unknown = null;
        try { value = JSON.parse(i.value ?? 'null'); } catch { value = null; }
        return { key: i.itemKey, value };
      });
    },
    async put(rows) {
      repo.putAll(rows.map((r) => new UserDataItem({
        ownerUuid: EXPLORE_OWNER, collection: r.collection, itemKey: r.key,
        value: JSON.stringify(r.value), valueType: 'json', sortOrder: 0,
      })));
    },
  };
}
