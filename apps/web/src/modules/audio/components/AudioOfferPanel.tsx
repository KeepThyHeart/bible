/**
 * The full player's body while it is open with nothing playing but something to offer: resume
 * (`audioStore.resumeOffer`: after a reload or a marked link, after leaving the chapter while paused,
 * after the stop timer) or the next chapter (`audioStore.finished`, Continue off). Shown in the
 * phone's full-screen player and the desktop pop-up in place of the playlist editor. Sound starts
 * only from these buttons: browsers allow it only after a tap.
 */

import { useTranslation } from 'react-i18next';
import { audioStore } from '../audioStore';
import { useStore } from '../../../hooks/useStore';
import { nextChapterOf, playAfterFinished } from './AudioFinished';
import { resumeButtonText, resumeTexts, verseRef } from './AudioResume';

/** The title the player shows above the offer, or null when there is no offer. */
export function useOfferTitle(): string | null {
  const { t } = useTranslation();
  const offer = useStore(audioStore, () => audioStore.resumeOffer);
  const finished = useStore(audioStore, () => audioStore.finished);
  const status = useStore(audioStore, () => audioStore.status);
  if (status !== 'idle') return null;
  if (offer) return verseRef(offer.book, offer.chapter, offer.reason === 'timer' && offer.stoppedAfter ? undefined : offer.verse);
  if (finished) return t('audio.finished.done', { ref: verseRef(finished.book, finished.chapter) });
  return null;
}

export function AudioOfferPanel({ variant }: { variant: 'phone' | 'desktop' }) {
  const { t } = useTranslation();
  const offer = useStore(audioStore, () => audioStore.resumeOffer);
  const finished = useStore(audioStore, () => audioStore.finished);
  const status = useStore(audioStore, () => audioStore.status);
  if (status !== 'idle' || (!offer && !finished)) return null;

  if (offer) {
    const { text } = resumeTexts(offer, t);
    const button = resumeButtonText(offer, t);
    const sub = offer.reason === 'linked' ? null : offer.reason === 'timer' && offer.stoppedAfter ? text : t('audio.resume.title');
    return (
      <div class={`audio-offer audio-offer--${variant}`} data-testid="audio-offer">
        {sub && <p class="audio-offer__sub">{sub}</p>}
        <button type="button" class="audio-btn audio-btn--primary audio-offer__main" onClick={() => { void audioStore.resumeFromOffer(); }} data-testid="audio-offer-resume">
          <i class="fa-solid fa-play" aria-hidden="true" />
          <span>{button}</span>
        </button>
        <button type="button" class="audio-offer__link" onClick={() => audioStore.dismissResume()} data-testid="audio-offer-close">
          {t('audio.resume.close')}
        </button>
      </div>
    );
  }

  const f = finished!;
  const next = nextChapterOf(f.book, f.chapter);
  return (
    <div class={`audio-offer audio-offer--${variant}`} data-testid="audio-offer">
      {next && (
        <button type="button" class="audio-btn audio-btn--primary audio-offer__main" onClick={() => { void playAfterFinished(false, next); }} data-testid="audio-offer-next">
          <i class="fa-solid fa-play" aria-hidden="true" />
          <span>{t('audio.finished.next', { ref: verseRef(next.book, next.chapter) })}</span>
        </button>
      )}
      <button type="button" class="audio-offer__link" onClick={() => { void playAfterFinished(false, { book: f.book, chapter: f.chapter }); }} data-testid="audio-offer-again">
        {t('audio.finished.again', { ref: verseRef(f.book, f.chapter) })}
      </button>
      <button type="button" class="audio-offer__link" onClick={() => audioStore.dismissFinished()} data-testid="audio-offer-close">
        {t('audio.resume.close')}
      </button>
    </div>
  );
}
