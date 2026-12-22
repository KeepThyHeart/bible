/**
 * The desktop transport bar, docked under the Bible toolbar when the player style is 'bar': the simple
 * player, like the phone's mini-player: skipping, play/pause, progress, the verse being read, Settings
 * (the same panel, under the gear), a button that opens the full player (the pop-up, with speed,
 * Repeat, Continue, Playlist and Settings) and stop.
 * In pop-up style it renders nothing while audio is active; the idle notice strip (for example "no
 * audio for this translation") shows in either style. The phone has its own player.
 */

import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Popover } from '@bible/ui';
import { focusAudioPlayer } from '@bible/audio';
import { audioStore } from '../audioStore';
import { useStore } from '../../../hooks/useStore';
import { useNowPlaying } from '../hooks/useNowPlaying';
import { AudioTransportButtons } from './AudioTransportButtons';
import { AudioProgress } from './AudioProgress';
import { AudioStatusLine } from './AudioStatusLine';
import { AudioFinished } from './AudioFinished';
import { AudioResume } from './AudioResume';
import { AudioTimerButton } from './AudioTimer';
import { AudioPassageProgress } from './AudioPassageProgress';
import { AudioElsewhere } from './AudioElsewhere';
import { AudioQuickSettings } from './AudioQuickSettings';

export function AudioTransportBar() {
  const { t } = useTranslation();
  const enabled = useStore(audioStore, () => audioStore.enabled);
  const layout = useStore(audioStore, () => audioStore.layout);
  const status = useStore(audioStore, () => audioStore.status);
  const notice = useStore(audioStore, () => audioStore.notice);
  const finished = useStore(audioStore, () => audioStore.finished);
  const resumeOffer = useStore(audioStore, () => audioStore.resumeOffer);
  const playerOpen = useStore(audioStore, () => audioStore.playerOpen);
  const style = useStore(audioStore, () => audioStore.prefs.playerStyle);
  const now = useNowPlaying();

  const [gearOpen, setGearOpen] = useState(false);
  const gearRef = useRef<HTMLButtonElement>(null);

  const idle = status === 'idle';
  const hidden = !enabled || layout !== 'desktop' || (!idle && style === 'popup');
  // Stopping, switching style or the feature going off must not leave the popover armed for next time.
  useEffect(() => { if (hidden || idle) setGearOpen(false); }, [hidden, idle]);

  if (!enabled || layout !== 'desktop') return null;
  if (idle) {
    // Nothing is playing, but the reader should hear why (e.g. no audio for this translation),
    // or a chapter was just read to its end (offer the next one).
    // An offer the open pop-up already shows is not repeated here.
    const offer = (finished || resumeOffer) && !playerOpen;
    if (!notice && !offer) return null;
    return (
      <div class="audio-transport audio-transport--notice" data-testid="audio-transport">
        {notice ? <AudioStatusLine /> : finished ? <AudioFinished variant="desktop" /> : <AudioResume variant="desktop" />}
      </div>
    );
  }
  if (style === 'popup') return null;

  return (
    <div class="audio-transport" role="toolbar" aria-label={t('audio.transport.label')} data-testid="audio-transport">
      <div class="audio-transport__row">
        <AudioTransportButtons />
        <AudioProgress />
        <span class="audio-transport__now" data-testid="audio-now-playing">{now.refLabel}</span>
        <AudioPassageProgress />
        <AudioTimerButton />
        <button
          type="button"
          class="audio-btn"
          ref={gearRef}
          aria-haspopup="dialog"
          aria-expanded={gearOpen}
          title={t('audio.quick.title')}
          aria-label={t('audio.quick.title')}
          data-testid="audio-gear"
          onClick={() => setGearOpen(o => !o)}
        >
          <i class="fa-solid fa-gear" aria-hidden="true" />
        </button>
        <button type="button" class="audio-btn" onClick={() => { audioStore.setPlayerStyle('popup'); requestAnimationFrame(() => focusAudioPlayer()); }} title={t('audio.transport.popOut')} aria-label={t('audio.transport.popOut')} data-testid="audio-popout">
          <i class="fa-solid fa-up-right-from-square" aria-hidden="true" />
        </button>
        <button type="button" class="audio-btn" onClick={() => audioStore.stop()} title={t('audio.transport.close')} aria-label={t('audio.transport.close')} data-testid="audio-close">
          <i class="fa-solid fa-xmark" aria-hidden="true" />
        </button>
      </div>
      <AudioElsewhere strip />
      <AudioStatusLine />
      <Popover
        open={gearOpen && !!now.moduleAbbr}
        anchor={gearOpen && gearRef.current ? gearRef.current.getBoundingClientRect() : null}
        onClose={() => setGearOpen(false)}
        label={t('audio.quick.title')}
        width={340}
        estimatedHeight={320}
        align="end"
        autoFocus
        className="audio-popover"
        insideRefs={[gearRef]}
      >
        {now.moduleAbbr && <AudioQuickSettings moduleAbbr={now.moduleAbbr} variant="desktop" />}
      </Popover>
    </div>
  );
}
