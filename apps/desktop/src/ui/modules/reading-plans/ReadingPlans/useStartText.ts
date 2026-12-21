import { useI18n } from '../../../contexts/useI18n';
import { rpTextWith } from '../rpText';
import type { StartBlockModel } from './ReadingBlocks';
import { useReadingPlanLabels } from './useReadingPlanLabels';

/** The banner's text: "Today's reading (plan): Genesis 1-3 · chapter 1 of 3", "Previous day's reading (plan): ..." or "Day 5 (plan): ..." for another day. */
export function useStartText(): (model: StartBlockModel) => string {
  const { t } = useI18n();
  const labels = useReadingPlanLabels();
  return ({ planKey, planName, reading: r, today, previousDay, day, chapter }) => {
    const params = { plan: labels.localizePlanName(planKey, planName), reading: labels.formatReading(r), day };
    const several = chapter && chapter.count > 1 ? chapter : null;
    if (today && several) {
      return rpTextWith(t, 'readingPlans.bar.labelChapter', "Today's reading ({plan}): {reading} · chapter {n} of {count}", { ...params, n: several.n, count: several.count });
    }
    if (today) return t('readingPlans.bar.label', params);
    if (previousDay) return rpTextWith(t, 'readingPlans.bar.labelPrevious', "Previous day's reading ({plan}): {reading}", params);
    const text = rpTextWith(t, 'readingPlans.bar.labelDay', 'Day {day} ({plan}): {reading}', params);
    return several ? `${text} · ${rpTextWith(t, 'readingPlans.reader.chapterOf', 'chapter {n} of {count}', { n: several.n, count: several.count })}` : text;
  };
}
