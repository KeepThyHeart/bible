/** 0235 codec hooks: category / categoryOf (section 13), parentIds and fkFields (section 14 B1). */
import { describe, it, expect } from 'vitest';
import { TestSqliteProvider } from '../../helpers/TestSqliteProvider';
import { createUserSchema } from '../../../Data/UserSchema';
import { createChangeTracker } from '../../../Sync/tracking/ChangeTracker';
import { createCodecRegistry, createCoreCodecs, type CodecContext } from '../../../Sync/codecs/RecordCodec';
import { moduleResolver } from './harness';

const RID = (n: number): string => n.toString(16).padStart(32, '0');
const reg = createCodecRegistry(createCoreCodecs());

function ctx(): CodecContext {
  const db = new TestSqliteProvider(':memory:');
  createUserSchema(db);
  return {
    sql: db, tracker: createChangeTracker(db), modules: moduleResolver({ 1: 'KJV' }),
    recordIdFor: () => RID(1), localKeyFor: () => undefined,
  };
}

describe('category (section 13)', () => {
  it('payload rule per table', () => {
    const w = ['user_note', 'user_commentary', 'note_verse_link', 'content_verse_link', 'journal_entry', 'prayer_item', 'prayer_update'];
    for (const t of w) expect(reg.byType(t)!.categoryOf!({}), t).toBe('writing');
    for (const t of ['user_text_markup', 'user_cross_reference', 'collection', 'reading_plan', 'user_reading_progress', 'user_data_item', 'memory_card']) {
      expect(reg.byType(t)!.categoryOf!({}), t).toBe('general');
    }
    const vl = reg.byType('verse_link')!;
    for (const s of ['note', 'document', 'journal', 'prayer']) expect(vl.categoryOf!({ source_type: s })).toBe('writing');
    expect(vl.categoryOf!({ source_type: 'user_data_item' })).toBe('general');
    const pin = reg.byType('pinned_item')!;
    expect(pin.categoryOf!({ item_type: 'note' })).toBe('writing');
    expect(pin.categoryOf!({ item_type: 'verse' })).toBe('general');
    expect(reg.byType('ext.kv')!.categoryOf).toBeUndefined();
  });

  it('row rule reads the type column', () => {
    const c = ctx();
    const vl = c.sql.execute("INSERT INTO verse_link (source_type, source_id, verse_id_start, verse_id_end) VALUES ('journal', 1, 1, 1)").lastInsertRowId!;
    const vl2 = c.sql.execute("INSERT INTO verse_link (source_type, source_id, verse_id_start, verse_id_end) VALUES ('user_data_item', 1, 1, 1)").lastInsertRowId!;
    const coll = c.sql.execute("INSERT INTO collection (name) VALUES ('c')").lastInsertRowId!;
    const pin = c.sql.execute("INSERT INTO pinned_item (collection_id, item_type, verse_id_start, verse_id_end) VALUES (?, 'verse', 1, 1)", [coll]).lastInsertRowId!;
    expect(reg.byType('verse_link')!.category!(String(vl), c)).toBe('writing');
    expect(reg.byType('verse_link')!.category!(String(vl2), c)).toBe('general');
    expect(reg.byType('pinned_item')!.category!(String(pin), c)).toBe('general');
    expect(reg.byType('user_note')!.category!('999', c)).toBe('writing');
  });
});

describe('parentIds / fkFields (14 B1)', () => {
  it('returns the record ids of resolved foreign keys only', () => {
    const note = reg.byType('user_note')!;
    expect(note.fkFields).toEqual(['user_commentary_id', 'parent_note_id']);
    expect(note.parentIds!({ user_commentary_id: RID(1), parent_note_id: null, content: 'x' })).toEqual([RID(1)]);
    expect(reg.byType('note_verse_link')!.parentIds!({ note_id: RID(2) })).toEqual([RID(2)]);
    const pin = reg.byType('pinned_item')!;
    expect(pin.parentIds!({ collection_id: RID(3), item_type: 'note', reference_id: RID(4) })).toEqual([RID(3), RID(4)]);
    expect(pin.parentIds!({ collection_id: RID(3), item_type: 'verse', reference_id: 42 })).toEqual([RID(3)]);
    expect(reg.byType('user_cross_reference')!.parentIds!({})).toEqual([]);
  });
});
