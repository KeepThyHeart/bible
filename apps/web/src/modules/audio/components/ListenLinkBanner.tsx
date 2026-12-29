/**
 * The banner at the top of the player while it plays a "listen on your phone" link: what is being listened to (the
 * plan and day, when the link names them), that progress is not saved, and that Play starts it. Shown only while that
 * linked listening is on screen.
 */
import { useEffect, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../../hooks/useStore';
import { linkedListen } from '../listenLinkOpen';
import type { RpT } from '../../reading-plans/rpT';

export function ListenLinkBanner() {
  const { i18n } = useTranslation();
  const linked = useStore(linkedListen, () => linkedListen.current);
  const locale = i18n?.resolvedLanguage || i18n?.language || 'en';
  const [t, setT] = useState<RpT | null>(null);
  useEffect(() => {
    if (!linked) return;
    let cancelled = false;
    void import('../../reading-plans/rpT').then((m) => m.loadRpTranslator(locale)).then((tr) => { if (!cancelled) setT(() => tr); });
    return () => { cancelled = true; };
  }, [locale, !!linked]);
  if (!linked || !t) return null;
  const heading = linked.day === undefined ? null
    : linked.plan ? t('readingPlans.listen.player.heading', { plan: t(`readingPlans.stock.${linked.plan}.name`), day: linked.day })
      : t('readingPlans.listen.player.headingDay', { day: linked.day });
  return (
    <div class="audio-linked" role="note" data-testid="listen-link-banner">
      {heading ? <strong class="audio-linked__heading">{heading}</strong> : null}
      <span>{t('readingPlans.listen.player.banner')}</span>
      <span>{t('readingPlans.listen.player.start')}</span>
    </div>
  );
}
