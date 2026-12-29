/**
 * Shown in place of the progress bar while a pause or a spoken reference plays before a reading: which reference is
 * coming, large enough to read at a glance (a recording speaks only the chapter name before a mid-chapter reading).
 */
import { useTranslation } from 'react-i18next';
import type { AudioPassage } from '@bible/audio';
import { audioStore } from '../audioStore';
import { useStore } from '../../../hooks/useStore';
import { moduleStore } from '../../../stores/moduleStore';

export function passageText(p: AudioPassage): string {
  const name = moduleStore.getBookName(p.book) || String(p.book);
  const a = p.verse !== undefined ? `${p.chapter}:${p.verse}` : `${p.chapter}`;
  if (p.endChapter !== undefined && p.endChapter !== p.chapter) return `${name} ${a}\u2013${p.endChapter}${p.endVerse !== undefined ? `:${p.endVerse}` : ''}`;
  if (p.endVerse !== undefined && p.endVerse !== p.verse) return `${name} ${a}\u2013${p.endVerse}`;
  return `${name} ${a}`;
}

/** True while the up-next line stands in for the progress bar. */
export function useLeadIn(): boolean {
  return useStore(audioStore, () => audioStore.upNextPassage !== null);
}

export function AudioUpNext() {
  const { t } = useTranslation();
  const passage = useStore(audioStore, () => audioStore.upNextPassage);
  const label = useStore(audioStore, () => audioStore.passageLabel);
  if (!passage) return null;
  return (
    <div class="audio-upnext" role="status" data-testid="audio-up-next">
      <span class="audio-upnext__cap">{t('audio.upNext')}</span>
      <span class="audio-upnext__ref">{label ?? passageText(passage)}</span>
    </div>
  );
}
