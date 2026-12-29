import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { getLocalizedBookName } from '../../utils/bookNames';
import { openReadingInBible } from './SectionPage';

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

/**
 * What to read before the step's first question, with Open in Bible (the same as the section's): the step's own
 * verses, the whole section, the key verses or the passages elsewhere. Nothing for a step without verses to name.
 */
export function StepReadingCard({ section, step, title }: { section: Section; step: Step; title?: string }) {
  const { t } = useTranslation();
  const r = Explore.stepReading(section, step);
  if (!r) return null;
  const ref = Explore.rangesRef(r.ranges, getLocalizedBookName);
  return (
    <div class="explore-advice explore-step__reading" data-fk="step-reading" data-reading={r.kind}>
      <span class="explore-advice__text">{t(`explore.step.reading.card.${r.kind}`, { ref })}</span>
      <button type="button" class="kth-btn" onClick={() => openReadingInBible({ ranges: r.ranges }, title ? { title } : undefined)}>{t('explore.section.openInBible')}</button>
    </div>
  );
}
