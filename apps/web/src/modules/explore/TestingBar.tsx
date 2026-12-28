import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import type { Explore } from '@bible/core/browser';
import type { ExploreNav } from './routes';
import { useController } from './useController';

export interface TestingBarProps { ctl: Explore.ExploreController; nav: ExploreNav }

/** Shown only while the testing switch is on: a thin bar with Turn off and Delete test progress. Nothing links here. */
export function TestingBar({ ctl }: TestingBarProps) {
  const { t } = useTranslation();
  useController(ctl);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (asking) cancel.current?.focus(); }, [asking]);
  if (!ctl.testing) return null;

  const remove = () => {
    setAsking(false);
    ctl.deleteTestProgress().then(
      (n) => setNote(t('explore.testing.deleted', { count: n })),
      () => setNote(t('explore.testing.deleteFailed')),
    );
  };
  return (
    <div class="explore-testing-bar" role="region" aria-label={t('explore.testing.label')}>
      <p class="explore-testing-bar__text">{t('explore.testing.bar')}</p>
      <button type="button" class="kth-btn explore-btn" onClick={() => { ctl.disableTesting(); setNote(null); }}>{t('explore.testing.off')}</button>
      <button type="button" class="kth-btn explore-btn" onClick={() => { setNote(null); setAsking(true); }}>{t('explore.testing.delete')}</button>
      {note && <p class="explore-testing-bar__text" role="status">{note}</p>}
      {asking && (
        <div class="explore-testing-bar__dialog" role="alertdialog" aria-modal="true" aria-label={t('explore.testing.confirmTitle')} onKeyDown={(e) => { if (e.key === 'Escape') setAsking(false); }}>
          <p>{t('explore.testing.confirm')}</p>
          <div class="explore-section__row">
            <button type="button" class="kth-btn kth-btn--primary explore-btn" ref={cancel} onClick={() => setAsking(false)}>{t('explore.testing.keep')}</button>
            <button type="button" class="kth-btn explore-btn" onClick={remove}>{t('explore.testing.deleteNow')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
