import type { DisplayVersification } from '../../../Data/Versification/SynodalKjv';

/** One row of `GET /api/modules` (the web shape). */
export interface ModuleListItem {
  module_id: number | undefined;
  abbreviation: string | undefined;
  name: string;
  type: string;
  language_code: string | undefined;
  /** The module file's stable identity. */
  module_uuid?: string;
  display_versification: DisplayVersification;
}

/** One row of `GET /api/books`. */
export interface BookListItem {
  book_number: number;
  book_name: string;
  book_abbreviation: string | undefined;
  testament: string;
  chapter_count: number;
}

export interface ModuleSectionGroup {
  sections: import('./siteSettingsModel').ModuleSection[];
  descriptions: Record<string, { title?: string; description?: string }>;
  sortOrders: Record<string, number>;
}

/** `GET /api/module-sections`: `{ configured: false }` when the host has no settings file. */
export type ModuleSectionsResponse =
  | { configured: false }
  | {
      configured: true;
      about: string | null;
      bibles: ModuleSectionGroup;
      commentaries: ModuleSectionGroup;
      dictionaries: ModuleSectionGroup;
    };
