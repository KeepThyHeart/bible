/**
 * "Continue to the next chapter" as an on/off switch on the player (like an "Autoplay" switch),
 * captioned on the phone: the switch shape says on or off, so no icon has to. Hovering shows what
 * it does (title); pressing it flashes what it now does, since a phone has no hover.
 * Repeat is a playlist setting: `RepeatToggle`, in the Playlist panel.
 */

import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { audioStore } from '../audioStore';
import { useStore } from '../../../hooks/useStore';

export function PlaybackToggles({ large }: { large?: boolean }) {
  const { t } = useTranslation();
  const prefs = useStore(audioStore, () => audioStore.prefs);
  const queue = useStore(audioStore, () => audioStore.queue);
  const [hint, setHint] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const flash = (text: string) => {
    setHint(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setHint(''), 1800);
  };

  const cont = prefs.continueAfterChapter === 'next-chapter';
  // A typed list decides its own chapters, so "continue" does nothing there.
  const typed = queue?.kind === 'list';
  const cls = `audio-btn audio-switch-btn${large ? ' audio-tool' : ''}`;

  return (
    <div class="audio-toggles">
      <button
        type="button"
        class={cls}
        role="switch"
        aria-checked={cont}
        disabled={typed}
        title={typed ? t('audio.continue.listHint') : t('audio.continue.label')}
        aria-label={t('audio.continue.label')}
        data-testid="audio-continue"
        onClick={() => {
          audioStore.setContinueAfterChapter(!cont);
          flash(cont ? t('audio.continue.off') : t('audio.continue.on'));
        }}
      >
        <span class={`audio-switch${cont ? ' audio-switch--on' : ''}`} aria-hidden="true"><span class="audio-switch__thumb" /></span>
        {large && <span class="audio-tool__caption">{t('audio.continue.short')}</span>}
      </button>
      <span class={`audio-toggles__hint${hint ? ' audio-toggles__hint--shown' : ''}`} role="status" aria-live="polite">{hint}</span>
    </div>
  );
}


/** A labelled on/off switch row (a full-width touch target), for the Playlist pop-up. */
function SwitchRow({ on, label, onToggle, testId }: { on: boolean; label: string; onToggle(): void; testId: string }) {
  return (
    <button type="button" class="audio-repeat-row" role="switch" aria-checked={on} data-testid={testId} onClick={onToggle}>
      <span class={`audio-switch${on ? ' audio-switch--on' : ''}`} aria-hidden="true"><span class="audio-switch__thumb" /></span>
      <span>{label}</span>
    </button>
  );
}

/**
 * Repeat the playlist (loop "list"): in the Playlist pop-up only, since only a playlist repeats. A
 * stored "passage" also shows as on.
 */
export function RepeatToggle() {
  const { t } = useTranslation();
  const repeat = useStore(audioStore, () => audioStore.prefs.passageLoop) !== 'once';
  return <SwitchRow on={repeat} label={t('audio.loop.playlist')} testId="audio-repeat" onToggle={() => audioStore.setPassageLoop(repeat ? 'once' : 'list')} />;
}

/** Randomize the playlist's order (each time round, with Repeat). */
export function ShuffleToggle() {
  const { t } = useTranslation();
  const on = useStore(audioStore, () => audioStore.prefs.passageShuffle);
  return <SwitchRow on={on} label={t('audio.loop.shuffle')} testId="audio-shuffle" onToggle={() => audioStore.setPassageShuffle(!on)} />;
}
