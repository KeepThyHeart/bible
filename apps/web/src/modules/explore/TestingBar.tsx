import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import type { Explore } from '@bible/core/browser';
import type { ExploreNav } from './routes';
import { useController } from './useController';

export interface TestingBarProps { ctl: Explore.ExploreController; nav: ExploreNav; /** Home and testing pages: offer the delete when test rows are left with the switch off. */ showLeftover?: boolean }

/**
 * Shown while the testing switch is on: a thin bar with Turn off and Delete test progress. With the switch off, a small
 * Delete test progress button shows on the home page only while test rows are left. Nothing else links here.
 */
export function TestingBar({ ctl, showLeftover }: TestingBarProps) {
  const { t } = useTranslation();
  const version = useController(ctl);
  const [left, setLeft] = useState(false);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (asking) cancel.current?.focus(); }, [asking]);
  const on = ctl.testing;
  useEffect(() => {
    if (on || !showLeftover) { setLeft(false); return undefined; }
    let live = true;
    ctl.hasTestProgress().then((x) => { if (live) setLeft(x); }, () => undefined);
    return () => { live = false; };
  }, [ctl, on, showLeftover, version]);
  if (!on && !left && !note) return null;

  const remove = () => {
    setAsking(false);
    ctl.deleteTestProgress().then(
      (n) => setNote(t('explore.testing.deleted', { count: n })),
      () => setNote(t('explore.testing.deleteFailed')),
    );
  };
  return (
    <div class="explore-testing-bar" role="region" aria-label={t('explore.testing.label')}>
      {on && <p class="explore-testing-bar__text">{t('explore.testing.bar')}</p>}
      {on && <button type="button" class="kth-btn explore-btn" onClick={() => { void ctl.disableTesting(); setNote(null); }}>{t('explore.testing.off')}</button>}
      {(on || left) && <button type="button" class="kth-btn explore-btn" aria-label={t('explore.testing.delete')} onClick={() => { setNote(null); setAsking(true); }}>{t('explore.testing.deleteShort')}</button>}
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
