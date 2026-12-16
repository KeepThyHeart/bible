/** Desktop wire shapes for Bible text: `formatting` and `metadata` instead of the web's `footnotes`/`section_heading`. */
import { VerseIdHelper, formatVerseText, stripOsisTags } from '@bible/core';
import type { BibleVerse, InterlinearWord } from '@bible/core';

export function toDesktopVerse(verse: BibleVerse) {
  const parsed = VerseIdHelper.parse(verse.verseId);
  const { textHtml, isParagraphStart } = formatVerseText(verse);
  return {
    verse_id: verse.verseId,
    book_number: parsed.bookNumber,
    chapter: parsed.chapter,
    verse: parsed.verse,
    text: verse.text,
    text_html: textHtml,
    is_paragraph_start: isParagraphStart,
    words_of_christ: verse.hasWordsOfChrist(),
    formatting: verse.formattingData,
    metadata: verse.metadata,
  };
}

/** One interlinear word. Some sources carry raw OSIS/SWORD markup (e.g. <divineName>) in word and gloss: strip it so it never reaches the renderer. */
export function toDesktopInterlinearWord(word: InterlinearWord) {
  return {
    wordPositionStart: word.wordPositionStart,
    wordPositionEnd: word.wordPositionEnd,
    originalWord: word.originalWord ? stripOsisTags(word.originalWord) : '',
    transliteration: word.transliteration,
    strongsNumber: word.strongsNumber,
    morphology: word.morphology,
    lemma: word.lemma,
    gloss: word.gloss ? stripOsisTags(word.gloss) : word.gloss,
  };
}
