import { useEffect, useMemo, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { DEFAULT_PRACTICE_LABELS, PRACTICE_STRING_KEYS, mergePracticeLabels } from '@bible/ui';
import type { PracticeLabels } from '@bible/ui';
import { loadNamespace } from '../../i18n';

/**
 * The labels of Practice's question components, from the `quiz.practice.*` catalog keys (the same as the Quiz
 * module's Practice tab). The `quiz` catalog namespace is loaded here, so the keys exist even when the Quiz
 * module never ran; until it is in, the English defaults show.
 */
export function useQuestionLabels(): PracticeLabels {
  const { t, i18n } = useTranslation();
  const [loaded, setLoaded] = useState(0);
  useEffect(() => {
    let live = true;
    void loadNamespace('quiz').catch(() => undefined).then(() => { if (live) setLoaded((n) => n + 1); });
    return () => { live = false; };
  }, [i18n?.language]);
  return useMemo(() => {
    const out: Record<string, unknown> = {};
    const has = (k: string) => { const v = t(k); return typeof v === 'string' && v !== k ? v : undefined; };
    for (const k of PRACTICE_STRING_KEYS) {
      const v = has(`quiz.practice.${k}`);
      if (v !== undefined) out[k] = v;
    }
    const names: Record<string, string> = {};
    for (const a of Object.keys(DEFAULT_PRACTICE_LABELS.activityNames)) {
      const v = has(`quiz.practice.activity.${a}`);
      if (v !== undefined) names[a] = v;
    }
    if (Object.keys(names).length) out.activityNames = { ...DEFAULT_PRACTICE_LABELS.activityNames, ...names };
    const levels = [0, 1, 2].map((i, n) => has(`quiz.practice.level${i}`) ?? DEFAULT_PRACTICE_LABELS.levelNames[n]!);
    out.levelNames = levels;
    return mergePracticeLabels(out as Partial<PracticeLabels>);
  }, [t, loaded]);
}
