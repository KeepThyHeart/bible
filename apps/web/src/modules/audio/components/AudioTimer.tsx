/**
 * The stop timer: a "Timer" tile on the full player (phone and desktop pop-up) that opens a small
 * panel, and a badge ("◷ ~34 min") wherever the player shows while one is set.
 *
 * The panel: a list of times (Off, 15, 30, 45, 60 min; tapping one starts it; "…" swaps them for a box, 20 to begin
 * with, and Set) and "Stop at" the end of a paragraph (default) or
 * a chapter. Where it will stop is not shown: the time is approximate, so the badge reads "~34 min".
 * The timer counts reading time only: pausing does not use it up. Picking a time turns Continue on,
 * except in a playlist, which decides its own chapters: there a note says when the playlist ends.
 * See `audioStore.timer` and `stopTimer.ts`.
 */

import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { TIMER_MINUTES } from '@bible/audio';
import { Popover } from '@bible/ui';
import { audioStore } from '../audioStore';
import { useStore } from '../../../hooks/useStore';

const minutesOf = (seconds: number) => Math.max(1, Math.round(seconds / 60));
/** The longest custom timer (ten hours). */
const MAX_CUSTOM_MINUTES = 600;
/** What the custom box shows first. */
const DEFAULT_CUSTOM_MINUTES = 20;

export function AudioTimerPanel({ onDone, onResize }: { onDone?(): void; onResize?(): void } = {}) {
  const { t } = useTranslation();
  const minutes = useStore(audioStore.timer, () => audioStore.timer.minutes);
  const atEnd = useStore(audioStore.timer, () => audioStore.timer.atEnd);
  const unit = useStore(audioStore, () => audioStore.prefs.timerUnit);
  const queue = useStore(audioStore, () => audioStore.queue);
  const isList = queue?.kind === 'list';
  const chapterRead = useStore(audioStore.follow, () => (audioStore.follow.verseId === null ? null : Math.floor(audioStore.follow.verseId / 1000)));
  // A playlist ends by itself: how soon (re-estimated as the reading moves on to another chapter or passage).
  const [listEnds, setListEnds] = useState<number | null>(null);
  useEffect(() => {
    if (!isList) { setListEnds(null); return; }
    let live = true;
    void audioStore.estimateReadingEnd().then(s => { if (live) setListEnds(s); });
    return () => { live = false; };
  }, [isList, queue?.index, chapterRead]);

  // A time from the list, or Custom (any other number of minutes, typed in a box under the list).
  const listed = minutes !== null && (TIMER_MINUTES as readonly number[]).includes(minutes);
  const [customOpen, setCustomOpen] = useState(minutes !== null && !listed);
  const custom = customOpen || (minutes !== null && !listed);
  const [draft, setDraft] = useState(minutes !== null && !listed ? String(minutes) : String(DEFAULT_CUSTOM_MINUTES));
  const boxRef = useRef<HTMLInputElement>(null);
  const openCustom = () => {
    setCustomOpen(true);
    if (!draft.trim()) setDraft(String(DEFAULT_CUSTOM_MINUTES));
    requestAnimationFrame(() => { boxRef.current?.focus(); boxRef.current?.select(); });
  };
  const commit = () => {
    const n = Math.round(Number(draft));
    if (!draft.trim() || !Number.isFinite(n) || n < 1) return;
    const m = Math.min(n, MAX_CUSTOM_MINUTES);
    setDraft(String(m));
    audioStore.setTimer(m);
    onDone?.();
  };
  const closeCustom = () => { setCustomOpen(false); if (minutes !== null && !listed) audioStore.setTimer(null); };
  // Picking a time is the whole job: the panel closes (its tile then reads "~30 min").
  // The box view is laid out differently: the pop-up measures itself again.
  useEffect(() => { onResize?.(); }, [custom, isList && listEnds !== null]);
  const pick = (m: number | null) => { setCustomOpen(false); audioStore.setTimer(m); onDone?.(); };

  return (
    <div class="audio-timer" data-testid="audio-timer-panel">
      <span class="audio-timer__caption" id="audio-timer-minutes-label">{t('audio.timer.minutesHeading')}</span>
      {!custom && (
        <div class="audio-timer__times" role="radiogroup" aria-labelledby="audio-timer-minutes-label">
          {[null, ...TIMER_MINUTES].map(m => {
            const on = m === null ? minutes === null : minutes === m;
            return (
              <button
                key={m ?? 'off'}
                type="button"
                role="radio"
                aria-checked={on}
                class={`audio-timer__chip${on ? ' audio-timer__chip--on' : ''}`}
                onClick={() => pick(m)}
                data-testid={`audio-timer-${m ?? 'off'}`}
              >
                {m === null ? t('audio.timer.off') : m}
              </button>
            );
          })}
          <button
            type="button"
            class="audio-timer__chip"
            onClick={openCustom}
            title={t('audio.timer.custom')}
            aria-label={t('audio.timer.custom')}
            data-testid="audio-timer-custom"
          >
            …
          </button>
        </div>
      )}

      {/* "…": the buttons give way to a box (20 to start with), then Set and Cancel (back to the list). */}
      {custom && (
        <form class="audio-timer__custom" onSubmit={e => { e.preventDefault(); commit(); }}>
          <input
            ref={boxRef}
            class="audio-input audio-timer__input"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_CUSTOM_MINUTES}
            step={1}
            value={draft}
            aria-labelledby="audio-timer-minutes-label"
            data-testid="audio-timer-minutes"
            onInput={e => setDraft((e.target as HTMLInputElement).value)}
          />
          <div class="audio-timer__custom-actions">
            <button
              type="submit"
              class="audio-timer__chip audio-timer__chip--on"
              disabled={!draft.trim()}
              data-testid="audio-timer-set"
            >
              {t('audio.timer.set')}
            </button>
            <button type="button" class="audio-timer__chip" onClick={closeCustom} data-testid="audio-timer-custom-close">
              {t('audio.action.cancel')}
            </button>
          </div>
        </form>
      )}

      <label class="audio-timer__unit">
        <span>{t('audio.timer.stopAt')}</span>
        <select
          class="audio-select"
          value={unit}
          onInput={e => audioStore.setTimerUnit((e.target as HTMLSelectElement).value as 'paragraph' | 'chapter')}
          data-testid="audio-timer-unit"
        >
          <option value="paragraph">{t('audio.timer.paragraphEnd')}</option>
          <option value="chapter">{t('audio.timer.chapterEnd')}</option>
        </select>
      </label>

      {isList && listEnds !== null && (
        <p class="audio-timer__note" data-testid="audio-timer-list-note">
          {t(minutes !== null && atEnd ? 'audio.timer.listEndsFirst' : 'audio.timer.listEnds', { min: minutesOf(listEnds) })}
        </p>
      )}
    </div>
  );
}

/** "◷ 34 min" while a timer is set (nothing otherwise). `onClick` opens wherever the timer is set. */
export function AudioTimerBadge({ onClick }: { onClick?: () => void }) {
  const { t } = useTranslation();
  const minutes = useStore(audioStore.timer, () => audioStore.timer.minutes);
  const remaining = useStore(audioStore.timer, () => audioStore.timer.remaining);
  if (minutes === null) return null;
  const text = remaining !== null ? t('audio.timer.badge', { min: minutesOf(remaining) }) : t('audio.timer.label');
  const content = (
    <>
      <i class="fa-regular fa-clock" aria-hidden="true" />
      <span>{text}</span>
    </>
  );
  return onClick
    ? <button type="button" class="audio-timer-badge" onClick={onClick} title={t('audio.timer.label')} data-testid="audio-timer-badge">{content}</button>
    : <span class="audio-timer-badge" title={t('audio.timer.label')} data-testid="audio-timer-badge">{content}</span>;
}

/** The player's Timer tile: opens the panel in a pop-up. Shown only where the store can estimate. */
export function AudioTimerButton({ large }: { large?: boolean }) {
  const { t } = useTranslation();
  const available = useStore(audioStore, () => audioStore.timerAvailable);
  const minutes = useStore(audioStore.timer, () => audioStore.timer.minutes);
  const remaining = useStore(audioStore.timer, () => audioStore.timer.remaining);
  const [open, setOpen] = useState(false);
  const [, setLayoutTick] = useState(0); // re-renders the pop-up so it measures the panel again
  const btnRef = useRef<HTMLButtonElement>(null);
  if (!available) return null;
  const caption = minutes !== null && remaining !== null ? t('audio.timer.badge', { min: minutesOf(remaining) }) : t('audio.timer.label');
  return (
    <>
      <button
        type="button"
        ref={btnRef}
        class={`audio-btn${large ? ' audio-tool' : ''}${minutes !== null ? ' audio-timer-btn--on' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t('audio.timer.label')}
        aria-label={t('audio.timer.label')}
        onClick={() => setOpen(o => !o)}
        data-testid="audio-timer-button"
      >
        <i class="fa-regular fa-clock" aria-hidden="true" />
        {large && <span class="audio-tool__caption">{caption}</span>}
      </button>
      <Popover
        open={open}
        anchor={open && btnRef.current ? btnRef.current.getBoundingClientRect() : null}
        onClose={() => setOpen(false)}
        label={t('audio.timer.label')}
        width={320}
        estimatedHeight={330}
        align="center"
        autoFocus
        className="audio-popover"
        insideRefs={[btnRef]}
      >
        <AudioTimerPanel onDone={() => { setOpen(false); btnRef.current?.focus(); }} onResize={() => setLayoutTick(n => n + 1)} />
      </Popover>
    </>
  );
}
