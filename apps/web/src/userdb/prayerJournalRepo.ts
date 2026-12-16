/**
 * Worker repos `prayer` and `journal` (0279 r2 U1, decisions item 4): thin plain-DTO facades over the same `user_note`
 * rows desktop uses (`NotesController.getPrayerNotes` / `getJournalEntries`: `note_type` 'prayer' / 'journal'). No new
 * tables, so both already sync through `user_note`. Read methods are `get*`/`list*` (no `changed` event).
 * Like `annotationsRepo`, new rows are plain objects (the model classes are not in the browser barrel).
 * No side effects at module load.
 */
import { UserRepositories, type Sync } from '@bible/core/browser';

export type PrayerJournalKind = 'prayer' | 'journal';

export interface PrayerJournalDto {
  id: number;
  title: string | null;
  content: string;
  tags: string[];
  created: string;
  modified: string;
  /** Journal only: the entry's date (YYYY-MM-DD). */
  entryDate: string | null;
}

export interface PrayerJournalRepo {
  /** Newest-modified first. */
  list(limit?: number): Promise<PrayerJournalDto[]>;
  get(id: number): Promise<PrayerJournalDto | null>;
  /** Without `id` a new entry is made; with `id` that entry is updated (it must be of this kind). */
  save(a: { id?: number; title?: string; content: string; tags?: string[]; entryDate?: string }): Promise<PrayerJournalDto>;
  delete(id: number): Promise<boolean>;
}

interface NoteLike {
  noteId?: number; title?: string; content: string; noteType: string; tags?: string[];
  createdDate?: string; modifiedDate?: string; entryDate?: string;
}

const DOCUMENT_TYPE: Record<PrayerJournalKind, string> = { prayer: 'Prayer', journal: 'Journal' };

function toDto(n: NoteLike): PrayerJournalDto {
  return {
    id: n.noteId!, title: n.title ?? null, content: n.content, tags: [...(n.tags ?? [])],
    created: n.createdDate ?? '', modified: n.modifiedDate ?? '', entryDate: n.entryDate ?? null,
  };
}

export function createPrayerJournalRepo(sql: Sync.ISql, kind: PrayerJournalKind): PrayerJournalRepo {
  const notes = new UserRepositories.UserNoteRepository(sql);
  const ofKind = (id: number) => {
    const n = notes.getById(id);
    return n && n.noteType === kind ? n : undefined;
  };

  return {
    async list(limit) {
      const all = (notes.getByType(kind) as unknown as NoteLike[]).map(toDto);
      all.sort((a, b) => (a.modified === b.modified ? b.id - a.id : a.modified < b.modified ? 1 : -1));
      return limit && limit > 0 ? all.slice(0, limit) : all;
    },

    async get(id) {
      const n = ofKind(id);
      return n ? toDto(n as unknown as NoteLike) : null;
    },

    async save({ id, title, content, tags, entryDate }) {
      const cleanTitle = title?.trim() || undefined;
      if (id !== undefined) {
        const existing = ofKind(id);
        if (!existing) throw new Error(`${kind} entry not found`);
        existing.title = cleanTitle;
        existing.content = content;
        if (tags) existing.tags = tags;
        if (kind === 'journal' && entryDate) existing.entryDate = entryDate;
        return toDto(notes.update(existing) as unknown as NoteLike);
      }
      const now = new Date().toISOString();
      const row = {
        title: cleanTitle, content, contentFormat: 'html', noteType: kind, documentType: DOCUMENT_TYPE[kind],
        visibility: 'private', tags: tags ?? [], createdDate: now, modifiedDate: now,
        entryDate: kind === 'journal' ? (entryDate ?? now.slice(0, 10)) : undefined,
        getLinkedVerses: () => [], touch: () => undefined,
      };
      return toDto(notes.create(row as never) as unknown as NoteLike);
    },

    async delete(id) {
      if (!ofKind(id)) return false;
      return notes.delete(id);
    },
  };
}
