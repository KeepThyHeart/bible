import { useEffect } from 'react';
import type { DisplayVersification } from '@bible/core';
import { useBookNamesVersion } from '../../../utils/bookDisplayName';
import { useLayoutStore } from '../../../stores/useLayoutStore';
import { paneChapterLabel } from '../../../utils/paneNumbering';

/**
 * Keeps the dockview tab in sync with the passage the panel is showing.
 *
 * A Bible panel is one passage, so its tab is the passage: title
 * "Book Chapter", subtitle the translation abbreviation (the tab renderer
 * stacks the two). Both follow navigation, so the tab strip always reads as a
 * list of open passages rather than a row of identical "Bible" tabs.
 */
export function useDockviewTitleSync(args: {
  dockviewPanelApi: { setTitle: (title: string) => void } | undefined;
  panelId: string;
  hasPassage: boolean;
  abbreviation: string | undefined;
  currentBook: number;
  currentBookName: string;
  currentChapter: number;
  /** The Bible's display numbering (Synodal chapter in the tab title); KJV when omitted. */
  numbering?: DisplayVersification;
}) {
  const { dockviewPanelApi, panelId, hasPassage, abbreviation, currentBook, currentBookName, currentChapter, numbering = 'kjv' } = args;

  // Book names follow the UI language, so the tab is rebuilt when the language or its data changes.
  const namesVersion = useBookNamesVersion();

  // A module may override the title (task 0222: the plan reading tab shows the whole reading, "Genesis 4-6"); it wins while set and the passage title returns when cleared.
  const titleOverride = useLayoutStore((s) => s.titleOverrides.get(panelId));

  useEffect(() => {
    if (!dockviewPanelApi) return;
    if (titleOverride) {
      dockviewPanelApi.setTitle(titleOverride);
      return;
    }
    if (!hasPassage || !currentBookName || !currentChapter) return;
    dockviewPanelApi.setTitle(paneChapterLabel(currentBookName, currentBook, currentChapter, numbering));
  }, [dockviewPanelApi, hasPassage, currentBook, currentBookName, currentChapter, numbering, titleOverride, namesVersion]);

  useEffect(() => {
    if (!dockviewPanelApi || !abbreviation) return;
    const setDynamicSubtitle = useLayoutStore.getState().setDynamicSubtitle; // allow-getstate: effect - imperative store write outside render
    setDynamicSubtitle(panelId, abbreviation);
    return () => {
      useLayoutStore.getState().setDynamicSubtitle(panelId, null); // allow-getstate: cleanup effect - imperative store write outside render
    };
  }, [dockviewPanelApi, panelId, abbreviation]);
}
