/** What the practice engine needs from each app. Every port is async so it can cross IPC. */
import type { PracticeVerse } from './types';

export interface PracticeTextPort {
  /** Every verse of one book in the translation, in order, with paragraph and heading flags when known. */
  getBook(translation: string, book: number): Promise<PracticeVerse[]>;
}

/** One stored row (owner `app:practice`). */
export interface PracticeRow {
  collection: string;
  key: string;
  value: unknown;
}

/** The user-data store, narrowed to the practice owner. */
export interface PracticeRecordPort {
  list(collection: string): Promise<Array<{ key: string; value: unknown }>>;
  put(rows: PracticeRow[]): Promise<void>;
}

/** This device's id. Kept OUTSIDE the synced store (local setting / localStorage), so it never converges by sync. */
export interface DeviceIdPort {
  get(): string;
}
