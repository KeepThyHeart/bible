import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import type { Explore } from '@bible/core/browser';
import { routeTo } from './routes';
import type { ExploreNav } from './routes';

export interface TestingPageProps { ctl: Explore.ExploreController; nav: ExploreNav; keyText: string }

/**
 * `#/@explore/testing/<key>`: asks the server once whether the key is right. A right key turns the switch on
 * and goes home; anything else shows the same "not found" page as an unknown badge, and nothing more.
 */
export function TestingPage({ ctl, nav, keyText }: TestingPageProps) {
  const { t } = useTranslation();
  const [state, setState] = useState<'checking' | 'on' | 'no'>('checking');
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return undefined;
    asked.current = true;
    let timer = 0;
    ctl.enableTesting(keyText).then(
      (ok) => {
        if (!ok) { setState('no'); return; }
        setState('on');
        timer = window.setTimeout(() => nav.replace(routeTo.home()), 900);
      },
      () => setState('no'),
    );
    return () => window.clearTimeout(timer);
  }, [ctl, nav, keyText]);

  if (state === 'on') return <div class="explore-page"><p role="status">{t('explore.testing.on')}</p></div>;
  if (state === 'no') {
    return (
      <div class="explore-page">
        <p>{t('explore.notFound.badge')}</p>
        <button type="button" class="kth-btn explore-btn" onClick={() => nav.go(routeTo.home())}>{t('explore.notFound.home')}</button>
      </div>
    );
  }
  return <div class="explore-page" aria-busy="true" />;
}
