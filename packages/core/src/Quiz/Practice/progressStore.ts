/**
 * Practice progress in `user_data_item` (owner `app:practice`), through a {@link PracticeRecordPort}.
 *
 * | collection | itemKey | value |
 * |---|---|---|
 * | `passed` | `<bookId>|<deviceId>` | {@link PassedRow}: one row per book and device, written only by that device |
 * | `settings` | `current` | {@link PracticeSettings} (LWW) |
 *
 * Rows sync per record LWW by natural key. Passes are per-device rows, so the union over devices never loses one.
 * Rows of the earlier design (`pack`, `section`, `bucket`) are left alone and no longer read.
 */
import { UserDataItem, appOwner } from '../../Data/Models/User/UserDataItem';
import type { IUserDataRepository } from '../../Data/Repositories/IUserDataRepository';
import type { DeviceIdPort, PracticeRecordPort, PracticeRow } from './ports';
import { ACTIVITY_IDS, DEFAULT_SETTINGS, DETAIL_LEVELS, DIFFICULTIES } from './types';
import type { ActivityId, DetailLevel, Difficulty, PracticeSettings } from './types';

export const PRACTICE_OWNER = appOwner('practice');
export const PRACTICE_PASSED = 'passed';
export const PRACTICE_SETTINGS = 'settings';
const SETTINGS_KEY = 'current';

/** passage key -> activities passed there. */
export type PassMap = Map<string, Set<ActivityId>>;

export interface PassedRow {
  passages: Record<string, ActivityId[]>;
  at?: string;
}

const isActivity = (x: unknown): x is ActivityId => typeof x === 'string' && (ACTIVITY_IDS as readonly string[]).includes(x);
const isLevel = (x: unknown): x is DetailLevel => typeof x === 'number' && (DETAIL_LEVELS as readonly number[]).includes(x);

export function parsePassedRow(v: unknown): PassMap {
  const out: PassMap = new Map();
  const r = v as Partial<PassedRow> | null;
  if (!r || typeof r !== 'object' || !r.passages || typeof r.passages !== 'object') return out;
  for (const [k, list] of Object.entries(r.passages)) {
    if (!Array.isArray(list)) continue;
    const acts = list.filter(isActivity);
    if (acts.length) out.set(k, new Set(acts));
  }
  return out;
}

export function parseSettings(v: unknown): PracticeSettings {
  const r = v as Partial<PracticeSettings> | null;
  if (!r || typeof r !== 'object') return { ...DEFAULT_SETTINGS, selection: {}, difficulty: {} };
  const acts = Array.isArray(r.activities) ? ACTIVITY_IDS.filter((a) => r.activities!.includes(a)) : [];
  const levels = Array.isArray(r.levels) ? DETAIL_LEVELS.filter((l) => r.levels!.some((x) => isLevel(x) && x === l)) : [];
  const selection: Record<string, string[]> = {};
  if (r.selection && typeof r.selection === 'object') {
    for (const [k, list] of Object.entries(r.selection)) {
      if (Array.isArray(list)) selection[k] = list.filter((x): x is string => typeof x === 'string');
    }
  }
  const difficulty: Record<string, Difficulty> = {};
  if (r.difficulty && typeof r.difficulty === 'object') {
    for (const [k, d] of Object.entries(r.difficulty)) if ((DIFFICULTIES as readonly unknown[]).includes(d)) difficulty[k] = d as Difficulty;
  }
  return {
    ...(typeof r.book === 'number' && Number.isInteger(r.book) && r.book >= 1 && r.book <= 66 ? { book: r.book } : {}),
    auto: r.auto !== false,
    activities: acts.length ? acts : [...ACTIVITY_IDS],
    levels: levels.length ? levels : [...DETAIL_LEVELS],
    selection,
    difficulty,
  };
}

function splitKey(key: string): [string, string] | null {
  const i = key.lastIndexOf('|');
  return i <= 0 ? null : [key.slice(0, i), key.slice(i + 1)];
}

function union(into: PassMap, from: PassMap): void {
  for (const [k, acts] of from) {
    const have = into.get(k);
    if (have) acts.forEach((a) => have.add(a)); else into.set(k, new Set(acts));
  }
}

export class PracticeProgressStore {
  private pending = new Map<string, PracticeRow>();
  /** This device's own pass rows, by book id, as last loaded or written. */
  private own = new Map<string, PassMap>();

  constructor(private readonly port: PracticeRecordPort, private readonly device: DeviceIdPort) {}

  get deviceId(): string {
    return this.device.get();
  }

  /** Passes of every book (union over devices). bookId -> passage -> activities. */
  async loadAllPassed(): Promise<Map<string, PassMap>> {
    const out = new Map<string, PassMap>();
    const add = (key: string, value: unknown) => {
      const k = splitKey(key);
      if (!k) return;
      const map = parsePassedRow(value);
      if (k[1] === this.deviceId) {
        const mine = this.own.get(k[0]) ?? new Map();
        union(mine, map);
        this.own.set(k[0], mine);
      }
      if (!out.has(k[0])) out.set(k[0], new Map());
      union(out.get(k[0])!, map);
    };
    for (const r of await this.port.list(PRACTICE_PASSED)) add(r.key, r.value);
    for (const r of this.pending.values()) if (r.collection === PRACTICE_PASSED) add(r.key, r.value);
    return out;
  }

  /** Passes of one book (union over devices). */
  async loadPassed(bookId: string): Promise<PassMap> {
    return (await this.loadAllPassed()).get(bookId) ?? new Map();
  }

  /** Record a pass on this device's row (queued; written by {@link flush}). */
  addPass(bookId: string, passageKey: string, activity: ActivityId, at: string = new Date().toISOString()): void {
    const mine = this.own.get(bookId) ?? new Map<string, Set<ActivityId>>();
    const set = mine.get(passageKey) ?? new Set<ActivityId>();
    set.add(activity);
    mine.set(passageKey, set);
    this.own.set(bookId, mine);
    const passages: Record<string, ActivityId[]> = {};
    for (const [k, acts] of mine) passages[k] = ACTIVITY_IDS.filter((a) => acts.has(a));
    this.queue(PRACTICE_PASSED, `${bookId}|${this.deviceId}`, { passages, at } satisfies PassedRow);
  }

  async loadSettings(): Promise<PracticeSettings> {
    const pending = this.pending.get(`${PRACTICE_SETTINGS}\n${SETTINGS_KEY}`);
    if (pending) return parseSettings(pending.value);
    const rows = await this.port.list(PRACTICE_SETTINGS);
    return parseSettings(rows.find((r) => r.key === SETTINGS_KEY)?.value);
  }

  setSettings(s: PracticeSettings): void {
    this.queue(PRACTICE_SETTINGS, SETTINGS_KEY, parseSettings(s));
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  /** Write everything queued. A failed write keeps the rows queued for the next flush. */
  async flush(): Promise<void> {
    if (this.pending.size === 0) return;
    const rows = [...this.pending.values()];
    this.pending.clear();
    try {
      await this.port.put(rows);
    } catch (err) {
      for (const r of rows) {
        const id = `${r.collection}\n${r.key}`;
        if (!this.pending.has(id)) this.pending.set(id, r);
      }
      throw err;
    }
  }

  private queue(collection: string, key: string, value: unknown): void {
    this.pending.set(`${collection}\n${key}`, { collection, key, value: JSON.parse(JSON.stringify(value)) });
  }
}

/** A port over a synchronous `IUserDataRepository` (web `getUserData().items`, desktop main process). */
export function userDataRecordPort(repo: IUserDataRepository): PracticeRecordPort {
  return {
    async list(collection) {
      return repo.list(PRACTICE_OWNER, collection).map((i) => {
        let value: unknown = null;
        try { value = JSON.parse(i.value ?? 'null'); } catch { value = null; }
        return { key: i.itemKey, value };
      });
    },
    async put(rows) {
      repo.putAll(rows.map((r) => new UserDataItem({
        ownerUuid: PRACTICE_OWNER, collection: r.collection, itemKey: r.key,
        value: JSON.stringify(r.value), valueType: 'json', sortOrder: 0,
      })));
    },
  };
}
