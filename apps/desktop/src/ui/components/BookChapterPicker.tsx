import React, { useMemo } from 'react';
// Deep import, not the `@bible/core` barrel: the barrel's `export * from
// './Data'` chain drags in modules that assume a filesystem/Node runtime.
// This mirrors the existing `@bible/core/*` path mapping in tsconfig.json
// (added for the QuickJS guest bundle for the same reason) - importing only
// the one standalone, dependency-free file keeps the renderer bundle safe.
import type { SearchResult } from '@bible/core/types/search';
import { BookChapterPicker as SharedBookChapterPicker, Bdi } from '@bible/ui';
import type { BookChapterPickerLabels } from '@bible/ui';
import { useI18n } from '../contexts/useI18n';
import { localizedBookNames, localizedBookAliases } from '../constants/bibleBooks';
import { VerseIdHelper, referenceLocalesVersion, displayVerseCount, kjvVerseIdForDisplay } from '@bible/core';
import { useReferenceNumbering } from '../services/referenceNumbering';
import { kjvLocationForPickedChapter, paneChapterList, paneHeadingChapter } from '../utils/paneNumbering';
import { useSearchStore } from '../stores/useSearchStore';
import { usePreferencesStore } from '../stores/usePreferencesStore';
import { sanitizeHtml } from '../utils/sanitize';
// Section colour coding for the book grid lives in `constants/bibleSections`,
// shared with the search distribution sparkline so a book is the same hue
// wherever the reader meets it.
import { sectionButtonStyle } from '../constants/bibleSections';
import { PaneOverlay } from './shared/PaneOverlay';

interface BookChapterPickerProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (book: number, chapter: number, verse?: number) => void;
  currentBook?: number | null;
  currentChapter?: number | null;
}

const TITLE_ID = 'book-chapter-picker-title';

/**
 * Search results streamed into the picker. The search store is owned by another part of the app: this
 * only reads its state (and the wrapper calls its exported `performSearch` action, never mutating it
 * directly).
 */
const SearchResults: React.FC<{ query: string; onPick: (result: SearchResult) => void }> = ({ query, onPick }) => {
  const { t } = useI18n();
  const searchResults = useSearchStore(s => s.searchResults);
  const isSearching = useSearchStore(s => s.isSearching);
  const resultsForQuery = useSearchStore(s => s.resultsForQuery);
  return (
    <>
      {isSearching && resultsForQuery !== query && (
        <div className="text-center text-text-secondary py-8">
          {t('bookChapterPicker.searching')}
        </div>
      )}
      {!isSearching && resultsForQuery === query && searchResults.length === 0 && (
        <div className="text-center text-text-secondary py-8">
          {t('bookChapterPicker.noSearchResults')}
        </div>
      )}
      {resultsForQuery === query && searchResults.length > 0 && (
        <div className="flex flex-col gap-1" role="list" aria-label={t('bookChapterPicker.searchResultsLabel')}>
          {searchResults.map((result, i) => (
            <button
              key={`${result.module}-${result.verseId}-${i}`}
              type="button"
              role="listitem"
              className="text-start px-2 py-2 text-sm rounded border border-border hover:bg-background-hover transition-colors"
              onClick={() => onPick(result)}
            >
              <div className="font-semibold text-text-primary"><Bdi>{result.reference}</Bdi></div>
              <div
                className="text-text-secondary text-xs mt-0.5"
                dangerouslySetInnerHTML={{ __html: sanitizeHtml(result.snippet || result.text) }}
              />
            </button>
          ))}
        </div>
      )}
    </>
  );
};

/**
 * Desktop "go to passage" dialog: this file owns the modal frame (overlay, size, position, theme surface)
 * and the app data (localized names, i18n labels, search store); the picker itself is `@bible/ui`.
 */
const BookChapterPicker: React.FC<BookChapterPickerProps> = ({ isOpen, onClose, onSelect, currentBook, currentChapter }) => {
  // App-wide numbering: in a Synodal UI the picker lists, reads and types Synodal numbers; `onSelect` still gets KJV.
  const versification = useReferenceNumbering();
  const { t, localizer } = useI18n();
  // Locale book data loads on demand (task 0077): recompute once it is in.
  const refDataVersion = referenceLocalesVersion();
  const bookNames = useMemo(() => localizedBookNames(localizer), [localizer, refDataVersion]);
  const bookAliases = useMemo(() => localizedBookAliases(localizer), [localizer, refDataVersion]);
  const labels = useMemo<Partial<BookChapterPickerLabels>>(() => ({
    title: t('bookChapterPicker.goToPassage'),
    back: t('bookChapterPicker.back'),
    close: t('bookChapterPicker.close'),
    go: t('bookChapterPicker.go'),
    referencePlaceholder: t('bookChapterPicker.referencePlaceholder'),
    oldTestament: t('bookChapterPicker.oldTestament'),
    newTestament: t('bookChapterPicker.newTestament'),
    noMatchingBooks: t('bookChapterPicker.noMatchingBooks'),
    selectChapter: t('bookChapterPicker.selectChapter'),
    searchFor: (query: string) => t('bookChapterPicker.searchFor', { query }),
    // The number alone is not a name - say which chapter of which book, so it reads as a passage, not a digit.
    chapterOption: (book: string, chapter: number) => t('bookChapterPicker.chapterOption', { book, chapter }),
    selectVerse: t('bookChapterPicker.selectVerse'),
    goToChapter: (book: string, chapter: number) => t('bookChapterPicker.goToChapter', { book, chapter }),
    verseOption: (book: string, chapter: number, verse: number) => t('bookChapterPicker.verseOption', { book, chapter, verse }),
    alsoChooseVerse: t('bookChapterPicker.alsoChooseVerse'),
  }), [t]);
  // Off by default: a chapter pick goes straight to the chapter. "Also choose a verse" under the chapter
  // grid turns the verse step on, and the choice is kept with the other preferences.
  const pickerVerseStep = usePreferencesStore(s => s.pickerVerseStep);
  const setPickerVerseStep = usePreferencesStore(s => s.setPickerVerseStep);
  const icons = useMemo(() => ({
    back: <span aria-hidden="true" className="rtl-mirror">&larr;</span>,
  }), []);

  if (!isOpen) return null;

  // Clicking a search result opens that verse via the existing onSelect mechanism.
  const pickSearchResult = (result: SearchResult) => {
    const { bookNumber, chapter, verse } = VerseIdHelper.parse(result.verseId);
    onSelect(bookNumber, chapter, verse);
  };

  // One path for typed, chapter and verse picks: the picker speaks the display numbering, `onSelect` KJV.
  const pickPassage = (book: number, chapter: number, verse?: number) => {
    if (versification === 'kjv') {
      if (verse === undefined) onSelect(book, chapter);
      else onSelect(book, chapter, verse);
      return;
    }
    if (verse === undefined) {
      const at = kjvLocationForPickedChapter(book, chapter, versification);
      onSelect(book, at.chapter, at.verse);
      return;
    }
    const id = kjvVerseIdForDisplay(book, chapter, verse, versification);
    if (id === null) return; // Synodal-only verse: nothing to open
    const kjv = VerseIdHelper.parse(id);
    onSelect(kjv.bookNumber, kjv.chapter, kjv.verse);
  };

  return (
    // Portalled out of the dockview pane so the splitter cannot paint over it - see PaneOverlay.
    <PaneOverlay onDismiss={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={TITLE_ID}
        className="bg-surface rounded-lg shadow-xl w-[420px] max-h-[80vh] flex flex-col"
        style={{ backgroundColor: 'var(--theme-bg-primary)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <SharedBookChapterPicker
          current={{
            book: currentBook ?? null,
            chapter: currentBook && currentChapter ? paneHeadingChapter(currentBook, currentChapter, versification) : currentChapter,
          }}
          // Desktop's onSelect takes (book, chapter, verse?): the shared picker's endVerse is not forwarded.
          onPick={pickPassage}
          onClose={onClose}
          bookName={(book) => bookNames[book]}
          bookAliases={bookAliases}
          verseCount={(book, chapter) => displayVerseCount(book, chapter, versification)}
          chapters={(book) => paneChapterList(book, versification)}
          verseStep={pickerVerseStep}
          onVerseStepChange={setPickerVerseStep}
          labels={labels}
          icons={icons}
          titleId={TITLE_ID}
          // Desktop keeps its original reference dialect ("Jude 5" is chapter 5) and soft current-book tint.
          referenceSyntax="basic"
          currentBookAppearance="soft"
          cellStyle={sectionButtonStyle}
          search={{
            // `performSearch` is owned by the search store; this only invokes its exported action.
            onSearch: (query) => useSearchStore.getState().performSearch(query), // allow-getstate: event handler - search store owned elsewhere, invoking its exported action
            results: (query) => <SearchResults query={query} onPick={pickSearchResult} />,
          }}
        />
      </div>
    </PaneOverlay>
  );
};

export default BookChapterPicker;
