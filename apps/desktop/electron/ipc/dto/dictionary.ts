/** Desktop wire shapes for dictionaries: raw rows, no Strong's head parsing (that is the web shape). */
import type { DictionaryEntry, WordOccurrence, NewlineHandling } from '@bible/core';

export function toEntryDto(entry: DictionaryEntry, newlineHandling: NewlineHandling | undefined) {
  return {
    entry_id: entry.entryId,
    entry_key: entry.entryKey,
    word: entry.word,
    transliteration: entry.transliteration,
    pronunciation: entry.pronunciation,
    part_of_speech: entry.partOfSpeech,
    definition: entry.definition,
    etymology: entry.etymology,
    usage_notes: entry.usageNotes,
    semantic_range: entry.semanticRange,
    related_words: entry.relatedWords,
    example_verses: entry.exampleVerses,
    content_file: entry.contentFile,
    metadata: entry.metadata,
    newline_handling: newlineHandling,
  };
}

export function toSummaryDto(entry: DictionaryEntry) {
  return {
    entry_id: entry.entryId,
    entry_key: entry.entryKey,
    word: entry.word,
    definition: entry.definition,
    transliteration: entry.transliteration,
    part_of_speech: entry.partOfSpeech,
  };
}

export function toOccurrenceDto(occ: WordOccurrence) {
  return {
    occurrence_id: occ.occurrenceId,
    entry_key: occ.entryKey,
    verse_id: occ.verseId,
    bible_module: occ.bibleModule,
    translation_word: occ.translationWord,
    metadata: occ.metadata,
  };
}
