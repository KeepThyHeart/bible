/**
 * "Copy Passage" - the Bible pane's entry point into {@link PassageDialog}.
 *
 * This is only the adapter: it turns the Bible pane's vocabulary - a
 * `VerseContext` and a translation abbreviation - into the passage dialog's.
 *
 * Kept as its own component rather than folded into `BiblePaneOverlays` so the
 * pane keeps naming the thing it opens, and so the mode is chosen in one place
 * instead of at every call site.
 */

import React, { useMemo } from 'react';
import PassageDialog from './PassageDialog';
import type { BibleVerse, VerseContext } from '../services/verseCopyService';
import { getDisplayReference } from '../services/verseRangeService';
import { getLocalizedReferenceParser } from '../services/localizedReferenceParser';

export interface CopyOptionsDialogProps {
  verses: BibleVerse | BibleVerse[];
  /** `verses` split into separate passages (several search results), each copied on its own. */
  passages?: BibleVerse[][];
  context: VerseContext;
  /** Bible translation abbreviation for fetching new verses */
  bibleAbbreviation?: string;
  onClose: () => void;
  onCopy?: () => void;
  /** Opened by "Print...": the primary action prints instead of copying. */
  printFirst?: boolean;
}

const CopyOptionsDialog: React.FC<CopyOptionsDialogProps> = ({
  verses,
  passages,
  context,
  bibleAbbreviation,
  onClose,
  onCopy,
  printFirst,
}) => {
  const versesArray = useMemo(() => (Array.isArray(verses) ? verses : [verses]), [verses]);
  // Several passages: "John 3:16; Matthew 2:15", which the reference box reads back as the same passages.
  const reference = useMemo(
    () => passages && passages.length > 1
      ? passages
        .map(p => getDisplayReference(p, getLocalizedReferenceParser().getBookName(p[0].book_number)))
        .join('; ')
      : getDisplayReference(versesArray, context.bookName),
    [passages, versesArray, context.bookName],
  );

  return (
    <PassageDialog
      mode="copy"
      verses={versesArray}
      passages={passages}
      referenceText={reference}
      translation={bibleAbbreviation || context.translation}
      onClose={onClose}
      onCopied={onCopy}
      printFirst={printFirst}
    />
  );
};

export default CopyOptionsDialog;
