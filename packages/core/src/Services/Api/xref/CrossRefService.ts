import type { ICrossRefDataProvider } from '../../../Providers/interfaces';
import type { CrossReferenceGroupWithEntries } from '../../../Data/Repositories/ICrossReferenceRepository';
import type { ServiceContext } from '../ServiceContext';
import type { SyncOf } from '../types';
import type {
  CrossRefGroupWire,
  XrefGroupWithEntries,
  XrefRangeReverseRefDto,
  XrefReverseRefDto,
} from './types';

function toFull(rows: CrossReferenceGroupWithEntries[]): XrefGroupWithEntries[] {
  return rows.map(({ group, entries }) => ({
    group: {
      group_id: group.groupId,
      verse_id: group.verseId,
      verse_id_end: group.verseIdEnd,
      phrase: group.phrase,
      sort_order: group.sortOrder,
      metadata: group.metadata,
    },
    entries: entries.map((e) => ({
      entry_id: e.entryId,
      group_id: e.groupId,
      target_verse_id: e.targetVerseId,
      target_verse_end_id: e.targetVerseEndId,
      note: e.note,
      sort_order: e.sortOrder,
      metadata: e.metadata,
    })),
  }));
}

/**
 * Cross-reference reads. The mirror methods (`getGroupsForVerse`, `getEntryCount`) give the web
 * shape and answer an unknown module with an empty result. The `*Full` / `*OrNull` primitives give
 * desktop's shape (metadata included) and return null for an unknown module so each adapter can
 * keep its own answer.
 */
export class CrossRefService implements SyncOf<ICrossRefDataProvider> {
  constructor(private ctx: ServiceContext) {}

  private repo(module: string) {
    return this.ctx.modules.repo('crossRef', module);
  }

  getGroupsForVerse(module: string, verseId: number): CrossRefGroupWire[] {
    const full = this.groupsFull(module, verseId) ?? [];
    return full.map(({ group, entries }) => ({
      group: {
        group_id: group.group_id as number,
        verse_id: group.verse_id,
        verse_id_end: group.verse_id_end,
        phrase: group.phrase as string | null,
        sort_order: group.sort_order as number,
      },
      entries: entries.map((e) => ({
        entry_id: e.entry_id as number,
        group_id: e.group_id as number,
        target_verse_id: e.target_verse_id,
        target_verse_end_id: e.target_verse_end_id as number | null,
        note: e.note as string | null,
        sort_order: e.sort_order as number,
      })),
    }));
  }

  getEntryCount(module: string, verseId: number): { count: number } {
    return { count: this.entryCountOrNull(module, verseId) ?? 0 };
  }

  /** Whether the module is open and readable. */
  hasModule(module: string): boolean {
    return this.repo(module) !== null;
  }

  groupsFull(module: string, verseId: number): XrefGroupWithEntries[] | null {
    const repo = this.repo(module);
    return repo ? toFull(repo.getGroupsWithEntries(verseId)) : null;
  }

  groupsForRange(module: string, startVerseId: number, endVerseId: number): XrefGroupWithEntries[] | null {
    const repo = this.repo(module);
    return repo ? toFull(repo.getGroupsWithEntriesForRange(startVerseId, endVerseId)) : null;
  }

  reverseReferences(module: string, verseId: number): XrefReverseRefDto[] | null {
    const repo = this.repo(module);
    if (!repo) return null;
    return repo.getReverseReferences(verseId).map((r) => ({
      source_verse_id: r.sourceVerseId,
      phrase: r.phrase,
      note: r.note,
    }));
  }

  reverseReferencesForRange(module: string, startVerseId: number, endVerseId: number): XrefRangeReverseRefDto[] | null {
    const repo = this.repo(module);
    if (!repo) return null;
    return repo.getReverseReferencesForRange(startVerseId, endVerseId).map((r) => ({
      source_verse_id: r.sourceVerseId,
      phrase: r.phrase,
      note: r.note,
      target_verse_id_start: r.targetVerseIdStart,
      target_verse_id_end: r.targetVerseIdEnd,
    }));
  }

  entryCountOrNull(module: string, verseId: number): number | null {
    return this.repo(module)?.getEntryCount(verseId) ?? null;
  }
}
