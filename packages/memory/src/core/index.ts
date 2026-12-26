/**
 * The memory core's public surface (task 0114): the service, its API and
 * ports, the schema, the SQL adapter, the legacy import, and the public types.
 */

export { MemoryService, versesFromMenuArgs } from './service';
export type { MemoryServiceOptions } from './service';

export * from './api';
export { englishTranslate, formatMessage, setCoreTranslator, tc } from './messages';
export type { MessageParams, Translate } from './messages';
export type * from './ports';

export { installMemorySchema, MEMORY_TABLES, MEMORY_DDL } from './schema';
export { createSqlPort, MemoryStorageError } from './sqlPort';
export {
  importLegacyMemory,
  mergeLegacyMemory,
  legacyImportRecord,
  LEGACY_EXTENSION_ID,
  LEGACY_DB_NAME,
  LEGACY_SOURCE_KEY,
  LEGACY_MAX_VERSION,
} from './legacyImport';
export type {
  LegacyCounts,
  LegacyImportResult,
  LegacyImportOptions,
  LegacyMergeResult,
} from './legacyImport';
export { readMemoryStatus } from './status';
export {
  PRACTICE_MINUTES, DEFAULT_PRACTICE_MINUTES, PRACTICE_ACTIVITIES, DEFAULT_PRACTICE_SETTINGS,
  normalizePracticeSettings, resolvePracticeLists, practiceBlocked,
} from './practiceSettings';
export type { PracticeSettings, VerseMix } from './practiceSettings';
export {
  MAX_NEW_PER_DAY, SECONDS_PER_VERSE, startOfLocalDay, suggestedRung, verseStatus, todayQueue, anywayOrder, runQueue, runCounts, runKey,
} from './today';
export type { VerseStatus, VerseStatusInfo, TodayItem, TodayQueue } from './today';
export { deletedPassageActivity, reviveMergedPassages, pushCardsEnabled } from './maintenance';

export type * from './types';
export type {
  Weekday, WallTime, ReminderSlot, QuietHours, ReminderPlan, FireTime, JsonValue, ReminderItem,
  ReminderCapabilities, ReminderEvent, PushCardSettings, RecallGrade, PushCardState, PushCardRow,
  PushCandidate, PushStatus, PushSettingsView, RecallCardView, CardStackView,
} from './pushTypes';
