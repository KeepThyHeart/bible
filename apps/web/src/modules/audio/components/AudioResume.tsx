/**
 * The player open with nothing loaded, offering to resume (`audioStore.resumeOffer`): after a reload
 * or a marked link ("Isaiah 5:12 · [▶ Resume]"), after leaving the chapter while paused, or after the
 * stop timer ended the reading ("Stopped after Isaiah 9:7 · [▶ Resume at Isaiah 9:8]"). The strip
 * stands in for the phone's mini-player and the desktop bar; `AudioOfferPanel` is the full-size form.
 */

import { useTranslation } from 'react-i18next';
import { audioStore } from '../audioStore';
import type { ResumeOffer } from '../audioStore';
import { useStore } from '../../../hooks/useStore';
import { moduleStore } from '../../../stores/moduleStore';

export function verseRef(book: number, chapter: number, verse?: number): string {
  const name = moduleStore.getBookName(book) || String(book);
  return verse ? `${name} ${chapter}:${verse}` : `${name} ${chapter}`;
}

/** The offer's two lines: what it says, and what its button says. */
export function resumeTexts(r: ResumeOffer, t: (k: string, o?: Record<string, unknown>) => string): { text: string; button: string } {
  if (r.reason === 'timer' && r.stoppedAfter) {
    return {
      text: t('audio.resume.stoppedAfter', { ref: verseRef(r.book, r.chapter, r.stoppedAfter) }),
      button: t('audio.resume.playAt', { ref: verseRef(r.book, r.chapter, r.verse) }),
    };
  }
  if (r.reason === 'linked') return { text: verseRef(r.book, r.chapter, r.verse), button: t('audio.play') };
  return { text: verseRef(r.book, r.chapter, r.verse), button: t('audio.resume.play') };
}

/** The full player's button names the verse: "Resume at Isaiah 1:3". */
export function resumeButtonText(r: ResumeOffer, t: (k: string, o?: Record<string, unknown>) => string): string {
  if (r.reason === 'linked') return t('audio.play'); // a link opened here: nothing was left off
  return t('audio.resume.playAt', { ref: verseRef(r.book, r.chapter, r.verse) });
}

export function AudioResume({ variant }: { variant: 'phone' | 'desktop' }) {
  const { t } = useTranslation();
  const offer = useStore(audioStore, () => audioStore.resumeOffer);
  const status = useStore(audioStore, () => audioStore.status);
  if (!offer || status !== 'idle') return null;
  const { text, button } = resumeTexts(offer, t);

  return (
    <div class={`audio-finished audio-finished--${variant}`} role="status" data-testid="audio-resume">
      <span class="audio-finished__text">{text}</span>
      <button
        type="button"
        class="audio-btn audio-btn--primary audio-finished__next"
        onClick={() => {
          if (variant === 'phone') audioStore.openPlayer();
          void audioStore.resumeFromOffer();
        }}
        data-testid="audio-resume-play"
      >
        <i class="fa-solid fa-play" aria-hidden="true" />
        <span>{button}</span>
      </button>
      <button type="button" class="audio-btn" onClick={() => audioStore.dismissResume()} title={t('audio.resume.close')} aria-label={t('audio.resume.close')} data-testid="audio-resume-close">
        <i class="fa-solid fa-xmark" aria-hidden="true" />
      </button>
    </div>
  );
}
