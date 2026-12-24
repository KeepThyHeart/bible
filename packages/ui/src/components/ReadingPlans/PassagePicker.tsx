/** PassagePicker: a ReferencePicker that takes lists, whole books and spans of books (see `passageList.ts`). */
import { useMemo } from 'react';
import { ReadingPlans } from '@bible/core/browser';
import { ReferencePicker } from '../ReferencePicker';
import type { ReferencePickerLabels, ReferencePickerReader } from '../ReferencePicker';
import { formatPassage, lastPieceStart, parsePassageList } from './passageList';

export interface PassagePickerProps {
  id: string;
  value: string;
  onInputChange: (text: string) => void;
  /** The passages read, in the order typed. Clear `value` here. */
  onPassages: (ranges: ReadingPlans.ScopeRange[]) => void;
  bookName: (book: number) => string;
  labels: ReferencePickerLabels;
  locale?: string;
  dir?: 'ltr' | 'rtl';
}

/** "John 1-21" for a whole book, so the option is not the same words as the book suggestion under it. */
function optionLabel(r: ReadingPlans.ScopeRange, bookName: (book: number) => string): string {
  const { book } = ReadingPlans.splitVid(r.start);
  const chapters = ReadingPlans.chapterCount(book);
  const whole = r.start === ReadingPlans.bookStart(book) && r.end === ReadingPlans.bookEnd(book);
  return whole && chapters > 1 ? `${bookName(book)} 1-${chapters}` : formatPassage(r, bookName);
}

export function PassagePicker({ id, value, onInputChange, onPassages, bookName, labels, locale, dir }: PassagePickerProps) {
  const reader = useMemo<ReferencePickerReader>(() => ({
    read: (text) => {
      const got = parsePassageList(text, locale);
      return got.ok ? { label: got.ranges.map((r) => optionLabel(r, bookName)).join('; '), commit: () => onPassages(got.ranges) } : null;
    },
    pieceStart: lastPieceStart,
  }), [locale, bookName, onPassages]);

  // In a list, say which piece is the problem.
  const parsed = parsePassageList(value, locale);
  const bad = !parsed.ok && parsed.bad !== value.trim() ? parsed.bad : '';
  return (
    <ReferencePicker
      id={id}
      locale={locale}
      dir={dir}
      value={value}
      onInputChange={onInputChange}
      labels={bad ? { ...labels, invalid: `\u2068${bad}\u2069: ${labels.invalid}` } : labels}
      showInvalidMessage
      showLabel={false}
      reader={reader}
    />
  );
}
