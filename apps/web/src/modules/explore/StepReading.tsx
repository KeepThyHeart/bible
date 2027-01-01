import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { getLocalizedBookName } from '../../utils/bookNames';

type Section = Explore.SectionDef;
type Step = Pick<Explore.StepDef, 'stage' | 'ranges'>;

/** The short line under a step's title in the section's list ("Genesis 12:1-9", "Whole section", "Key verses: ..."). */
export function StepReadingLine({ section, step }: { section: Section; step: Step }) {
  const { t } = useTranslation();
  const r = Explore.stepReading(section, step);
  if (!r) return null;
  const ref = Explore.rangesRef(r.ranges, getLocalizedBookName);
  return <span class="explore-steprow__ref" data-reading={r.kind}>{t(`explore.step.reading.line.${r.kind}`, { ref })}</span>;
}
