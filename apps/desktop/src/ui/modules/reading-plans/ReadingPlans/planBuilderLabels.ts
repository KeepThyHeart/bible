/** Catalog labels for the plan builder's steps (task 0281, round 3): `readingPlans.create.*`. */
import { useMemo } from 'react';
import { DEFAULT_READING_PLAN_GUIDED_BUILDER_LABELS } from '@bible/ui';
import type { GroupKey, GuidedProblem, ReadingPlanDayListInputLabels, ReadingPlanGuidedBuilderLabels } from '@bible/ui';
import { useI18n } from '../../../contexts/useI18n';

const GROUP_KEYS = Object.keys(DEFAULT_READING_PLAN_GUIDED_BUILDER_LABELS.groupNames) as GroupKey[];
const PROBLEM_KEYS = Object.keys(DEFAULT_READING_PLAN_GUIDED_BUILDER_LABELS.problem) as GuidedProblem[];

export function useGuidedBuilderLabels(): ReadingPlanGuidedBuilderLabels {
  const { t } = useI18n();
  return useMemo(() => {
    const k = (key: string, params?: Record<string, unknown>) => t(`readingPlans.create.${key}`, params);
    return {
      stepOf: (step, total) => k('stepOf', { step, total }),
      stepWhat: k('stepWhat'),
      stepLength: k('stepLength'),
      stepDivide: k('stepDivide'),
      groups: k('groups'),
      groupNames: Object.fromEntries(GROUP_KEYS.map((g) => [g, k(`group.${g}`)])) as Record<GroupKey, string>,
      books: k('books'),
      booksShow: k('booksShow'),
      booksHint: k('booksHint'),
      manualNote: k('manualNote'),
      startOver: k('startOver'),
      oldTestament: t('readingPlans.builder.oldTestament'),
      newTestament: t('readingPlans.builder.newTestament'),
      picked: k('picked'),
      pickedNone: k('pickedNone'),
      removePick: (name) => k('removePick', { name }),
      order: t('readingPlans.builder.order'),
      orderAsPicked: k('orderAsPicked'),
      orderCanonical: k('orderCanonical'),
      orderChronological: k('orderChronological'),
      pickedSummary: (books, chapters) => k('pickedSummary', { books, chapters }),
      lengthDays: k('lengthDays'),
      lengthDaysUnit: k('lengthDaysUnit'),
      lengthEndDate: k('lengthEndDate'),
      lengthWeekdays: k('lengthWeekdays'),
      lengthWeekdaysHint: k('lengthWeekdaysHint'),
      lengthPerDay: k('lengthPerDay'),
      lengthPerDayUnit: k('lengthPerDayUnit'),
      streams: k('streams'),
      streamsOne: k('streamsOne'),
      streamsSeveral: (names) => k('streamsSeveral', { names }),
      together: k('together'),
      togetherHint: k('togetherHint'),
      alternate: k('alternate'),
      alternateHint: k('alternateHint'),
      split: k('split'),
      splitChapter: k('splitChapter'),
      splitChapterHint: k('splitChapterHint'),
      splitParagraph: k('splitParagraph'),
      splitParagraphHint: k('splitParagraphHint'),
      splitVerse: k('splitVerse'),
      splitVerseHint: k('splitVerseHint'),
      preview: t('readingPlans.builder.preview'),
      previewSummary: (days, minutes) => t('readingPlans.builder.previewSummary', { days, minutes }),
      previewDay: (day, readings) => t('readingPlans.builder.previewDay', { day, readings }),
      previewMore: (days) => k('previewMore', { days }),
      noteFewerDays: (days) => k('noteFewerDays', { days }),
      noteSplitChapters: k('noteSplitChapters'),
      problem: Object.fromEntries(PROBLEM_KEYS.map((p) => [p, k(`problem.${p}`)])) as Record<GuidedProblem, string>,
      back: t('readingPlans.nav.back'),
      next: k('next'),
      build: k('build'),
    };
  }, [t]);
}

export function useDayListLabels(): ReadingPlanDayListInputLabels {
  const { t } = useI18n();
  return useMemo(() => {
    const k = (key: string, params?: Record<string, unknown>) => t(`readingPlans.create.list.${key}`, params);
    return {
      title: k('title'),
      intro: k('intro'),
      example: k('example'),
      exampleTitle: k('exampleTitle'),
      exampleOne: k('exampleOne'),
      exampleThree: k('exampleThree'),
      exampleNote: k('exampleNote'),
      field: k('field'),
      placeholder: k('placeholder'),
      preview: t('readingPlans.builder.preview'),
      previewEmpty: k('previewEmpty'),
      day: (day) => t('readingPlans.editor.day', { day }),
      badLine: (line, piece) => k('badLine', { line, piece }),
      summary: (days) => k('summary', { days }),
      needsFixing: (lines) => k('needsFixing', { lines }),
      tooMany: (max) => k('tooMany', { max }),
      back: t('readingPlans.nav.back'),
      next: t('readingPlans.create.next'),
    };
  }, [t]);
}
