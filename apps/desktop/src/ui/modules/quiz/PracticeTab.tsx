import React, { useMemo } from 'react';
import { PracticePanel, DEFAULT_PRACTICE_LABELS, PRACTICE_STRING_KEYS } from '@bible/ui';
import type { PracticeLabels } from '@bible/ui';
import { useI18n } from '../../contexts/useI18n';
import { useBibleStore, DEFAULT_PANEL_ID } from '../../stores/useBibleStore';
import { getPracticeService, setPracticeLanguage } from './practiceAPI';

type PrimaryPanel = { currentBook: number; openTabs?: Array<{ abbreviation: string }>; activeTabIndex?: number };
type PanelsState = { panels: Map<string, PrimaryPanel> };

function primaryPanel(state: PanelsState): PrimaryPanel | undefined {
  return state.panels.get(DEFAULT_PANEL_ID) ?? state.panels.values().next().value;
}
const selectBook = (s: PanelsState): number => primaryPanel(s)?.currentBook ?? 0;
const selectAbbr = (s: PanelsState): string => {
  const p = primaryPanel(s);
  return p?.openTabs?.[p.activeTabIndex ?? 0]?.abbreviation ?? '';
};

/** Every placeholder the practice labels use, passed through so the shared component fills them. */
const PLACEHOLDERS = Object.fromEntries(
  ['mode', 'n', 'total', 'scope', 'text', 'passage', 'odd', 'oddPassage', 'word'].map((k) => [k, `{${k}}`]),
);

/** Practice mode of the Quiz pane: endless practice over the primary panel's Bible (task 0284). */
const PracticeTab: React.FC = () => {
  const { t, locale } = useI18n();
  const book = useBibleStore(selectBook);
  const abbreviation = useBibleStore(selectAbbr);
  setPracticeLanguage(locale);
  const service = getPracticeService();

  const labels = useMemo<Partial<PracticeLabels>>(() => {
    const out: Record<string, unknown> = {};
    for (const k of PRACTICE_STRING_KEYS) out[k] = t(`quizPane.practice.${k}`, PLACEHOLDERS);
    out.activityNames = Object.fromEntries(
      Object.keys(DEFAULT_PRACTICE_LABELS.activityNames).map((a) => [a, t(`quizPane.practice.activity.${a}`)]),
    );
    out.levelNames = [0, 1, 2].map((i) => t(`quizPane.practice.level.${i}`));
    return out as Partial<PracticeLabels>;
  }, [t]);

  return (
    <PracticePanel
      key={locale /* pack titles are read in the UI language */}
      service={service}
      translation={abbreviation}
      {...(book > 0 ? { currentBook: book } : {})}
      labels={labels}
    />
  );
};

export default PracticeTab;
