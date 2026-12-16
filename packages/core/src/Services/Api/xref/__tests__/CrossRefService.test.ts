import { describe, it, expect } from 'vitest';
import { CrossRefService } from '../CrossRefService';
import type { ServiceContext } from '../../ServiceContext';

const repo = {
  getGroupsWithEntries: (v: number) =>
    v === 1
      ? [{
          group: { groupId: 7, verseId: 1, verseIdEnd: 3, phrase: 'p', sortOrder: 0, metadata: { m: 1 } },
          entries: [{ entryId: 9, groupId: 7, targetVerseId: 5, targetVerseEndId: 6, note: 'n', sortOrder: 1, metadata: { e: 1 } }],
        }]
      : [],
  getGroupsWithEntriesForRange: () => [],
  getReverseReferences: () => [{ sourceVerseId: 2, phrase: 'x', note: 'y' }],
  getReverseReferencesForRange: () => [{ sourceVerseId: 2, phrase: 'x', note: 'y', targetVerseIdStart: 4, targetVerseIdEnd: 5 }],
  getEntryCount: (v: number) => (v === 1 ? 4 : 0),
};

const svc = new CrossRefService({
  modules: { repo: (type: string, abbr: string) => (type === 'crossRef' && abbr === 'TSK' ? repo : null) },
  limits: {},
} as unknown as ServiceContext);

describe('CrossRefService', () => {
  it('gives the web shape (no metadata, with verse_id_end)', () => {
    expect(svc.getGroupsForVerse('TSK', 1)).toEqual([{
      group: { group_id: 7, verse_id: 1, verse_id_end: 3, phrase: 'p', sort_order: 0 },
      entries: [{ entry_id: 9, group_id: 7, target_verse_id: 5, target_verse_end_id: 6, note: 'n', sort_order: 1 }],
    }]);
  });

  it('answers an unknown module with empty results on the mirror methods and null on the primitives', () => {
    expect(svc.getGroupsForVerse('NOPE', 1)).toEqual([]);
    expect(svc.getEntryCount('NOPE', 1)).toEqual({ count: 0 });
    expect(svc.groupsFull('NOPE', 1)).toBeNull();
    expect(svc.groupsForRange('NOPE', 1, 2)).toBeNull();
    expect(svc.reverseReferences('NOPE', 1)).toBeNull();
    expect(svc.reverseReferencesForRange('NOPE', 1, 2)).toBeNull();
    expect(svc.entryCountOrNull('NOPE', 1)).toBeNull();
    expect(svc.hasModule('NOPE')).toBe(false);
  });

  it('keeps metadata on the desktop primitives', () => {
    const [g] = svc.groupsFull('TSK', 1)!;
    expect(g.group.metadata).toEqual({ m: 1 });
    expect(g.entries[0].metadata).toEqual({ e: 1 });
  });

  it('counts and reverse references', () => {
    expect(svc.getEntryCount('TSK', 1)).toEqual({ count: 4 });
    expect(svc.reverseReferences('TSK', 1)).toEqual([{ source_verse_id: 2, phrase: 'x', note: 'y' }]);
    expect(svc.reverseReferencesForRange('TSK', 1, 9)![0]).toMatchObject({ target_verse_id_start: 4, target_verse_id_end: 5 });
  });
});
