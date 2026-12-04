import type { DisplayVersification } from '@bible/core';
import { numberingForBible } from '../../utils/paneNumbering';
import { useBiblePaneContext } from '../BiblePaneContext';

/**
 * The display numbering of the Bible a pane shows (the active tab's, or the named Bible's, as the
 * parallel view asks per column). KJV unless the module declares otherwise. See `utils/paneNumbering`.
 */
export function usePaneNumbering(abbreviation?: string): DisplayVersification {
  const { availableBibles, activeTab } = useBiblePaneContext();
  return numberingForBible(availableBibles, abbreviation ?? activeTab?.abbreviation);
}
