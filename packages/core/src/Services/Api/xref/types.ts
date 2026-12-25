import type { CrossRefGroupData, CrossRefEntryData } from '../../../Providers/dto';

/** Web wire shape for a phrase group: the provider DTO plus the additive `verse_id_end`. */
export type CrossRefGroupWire = Omit<CrossRefGroupData, 'group'> & {
  group: CrossRefGroupData['group'] & { verse_id_end: number };
};

/** Desktop shape: the web shape plus `metadata` on groups and entries; ids may be undefined (extensions). */
export interface XrefGroupDto {
  group_id: number | undefined;
  verse_id: number;
  /** End of the group's source passage (inclusive); equals `verse_id` for a single verse. */
  verse_id_end: number;
  phrase: string | undefined;
  sort_order: number | undefined;
  metadata: unknown;
}

export interface XrefEntryDto {
  entry_id: number | undefined;
  group_id: number | undefined;
  target_verse_id: number;
  target_verse_end_id: number | undefined;
  note: string | undefined;
  sort_order: number | undefined;
  metadata: unknown;
}

export interface XrefGroupWithEntries {
  group: XrefGroupDto;
  entries: XrefEntryDto[];
}

export interface XrefReverseRefDto {
  source_verse_id: number;
  phrase: string | undefined;
  note: string | undefined;
}

/** A reverse reference plus the passage it cites, so one chapter-wide reply can be split per verse. */
export interface XrefRangeReverseRefDto extends XrefReverseRefDto {
  target_verse_id_start: number;
  target_verse_id_end: number;
}

export type { CrossRefEntryData };
