import { useMemo } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { EXPLORE_QUESTION_LABEL_KEYS, mergeExploreQuestionLabels } from '@bible/ui';
import type { ExploreQuestionLabels } from '@bible/ui';

/** The labels of the Explore question components, from the `explore.q.*` catalog keys (English defaults for a missing key). */
export function useQuestionLabelsR2(): ExploreQuestionLabels {
  const { t, i18n } = useTranslation();
  return useMemo(() => {
    const out: Partial<ExploreQuestionLabels> = {};
    for (const k of EXPLORE_QUESTION_LABEL_KEYS) {
      const key = `explore.q.${k}`;
      const v = t(key);
      if (typeof v === 'string' && v !== key) out[k] = v;
    }
    return mergeExploreQuestionLabels(out);
  }, [t, i18n?.language]);
}
