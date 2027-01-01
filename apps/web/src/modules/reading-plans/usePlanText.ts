/** Names of plans, readings and dates in the UI language. */
import { useMemo } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { ReadingPlans } from '@bible/core/browser';
import { moduleStore } from '../../stores/moduleStore';
import type { PlanContent, SavedPlan } from './savedPlan';

export interface PlanText {
  t: (key: string, params?: Record<string, unknown>) => string;
  planName(plan: Pick<SavedPlan, 'key' | 'custom'>): string;
  description(key: string): string;
  reading(r: ReadingPlans.Reading, content?: PlanContent): string;
  readings(list: readonly ReadingPlans.Reading[]): string;
  day(content: PlanContent, n: number): string;
  minutes(readings: readonly ReadingPlans.Reading[]): number;
}

export function usePlanText(): PlanText {
  const { t: translate, i18n } = useTranslation();
  const lang = i18n?.language ?? 'en';
  return useMemo(() => {
    const t: PlanText['t'] = (key, params) => String(translate(`readingPlans.${key}`, params ?? {}));
    const bookName = (b: number): string => moduleStore.getBookName(b);
    const readings: PlanText['readings'] = (rs) => rs.map((r) => ReadingPlans.formatReading(r, bookName)).join('; ');
    const reading: PlanText['reading'] = (r, content) => {
      const text = ReadingPlans.formatReading(r, bookName);
      const track = r.track && content?.tracks?.find((x) => x.id === r.track);
      return track ? t('trackReading', { track: String(translate(`readingPlans.track.${track.id}`, track.name)), reading: text }) : text;
    };
    return {
      t,
      reading,
      planName: (p) => (p.custom ? p.custom.name || t('unnamed') : String(translate(`readingPlans.stock.${p.key}.name`, ReadingPlans.stockPlanName(p.key) ?? p.key))),
      description: (key) => String(translate(`readingPlans.stock.${key}.description`, ReadingPlans.getStockPlan(ReadingPlans.stockPlanKey(key))?.description ?? '')),
      readings,
      day: (content, n) => readings(content.day(n) ?? []),
      minutes: (readings) => ReadingPlans.estimateMinutes(readings.reduce((n, r) => n + ReadingPlans.readingVerseCount(r), 0)),
    };
    // `translate` changes identity with the language and when a late catalog arrives.
  }, [translate, lang]);
}
