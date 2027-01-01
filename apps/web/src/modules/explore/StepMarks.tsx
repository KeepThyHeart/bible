import { useTranslation } from 'react-i18next';

/** A small solid diamond with the word "Perfect": never only a picture, never the silver or gold star. */
export function PerfectMark() {
  const { t } = useTranslation();
  return (
    <span class="explore-perfect">
      <svg class="explore-perfect__gem" viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M6 0.5 11.5 6 6 11.5 0.5 6z" fill="currentColor" /></svg>
      <span class="explore-perfect__word">{t('explore.section.perfect')}</span>
    </span>
  );
}
