/**
 * The playback speed: a button showing the rate ("1.25×"); pressing it opens a pop-up with a slider
 * (in the current source's own steps and range: recordings 0.05, generated speech 0.1) and the usual
 * speeds as quick picks.
 */

/** Slider step when the source names none. */
const SLIDER_STEP = 0.05;

import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Popover } from '@bible/ui';
import { audioStore } from '../audioStore';
import { useStore } from '../../../hooks/useStore';
import { RATE_PRESETS, effectiveRate } from '@bible/audio';
import { formatRate } from './AudioControls';

export function AudioSpeedControl({ large }: { large?: boolean }) {
  const { t } = useTranslation();
  const rate = useStore(audioStore, () => audioStore.prefs.rate);
  const range = useStore(audioStore, () => audioStore.capabilities?.rate ?? null);
  const shown = range ? effectiveRate(rate, { rate: range }) : rate;
  const options = range ? RATE_PRESETS.filter(r => r >= range.min - 1e-9 && r <= range.max + 1e-9) : [];
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  // No speed range (nothing playing, or a source without speed control): nothing to choose.
  useEffect(() => { if (!range) setOpen(false); }, [range]);

  const listRef = useRef<HTMLUListElement>(null);
  // Put focus on the current speed once the pop-up has taken it (its own focus move runs first).
  useEffect(() => {
    if (!open) return;
    const h = requestAnimationFrame(() => {
      const opts = listRef.current?.querySelectorAll<HTMLElement>('[role="option"]');
      (opts && Array.from(opts).find(o => o.getAttribute('aria-selected') === 'true') || opts?.[0])?.focus();
    });
    return () => cancelAnimationFrame(h);
  }, [open]);

  const onListKey = (e: KeyboardEvent) => {
    const opts = Array.from(listRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
    const i = opts.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => { e.preventDefault(); opts[Math.min(opts.length - 1, Math.max(0, n))]?.focus(); };
    switch (e.key) {
      case 'ArrowDown': return go(i + 1);
      case 'ArrowUp': return go(i < 0 ? 0 : i - 1);
      case 'Home': return go(0);
      case 'End': return go(opts.length - 1);
      case 'Escape': // close the list only: not the phone player behind it
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        btnRef.current?.focus();
    }
  };

  const pick = (r: number) => {
    audioStore.setPrefs({ rate: r });
    setOpen(false);
    btnRef.current?.focus();
  };

  return (
    <div class={`audio-speed${large ? ' audio-speed--large' : ''}`} data-testid="audio-speed">
      <span class="audio-speed__sr" role="status" aria-live="polite">{range ? formatRate(shown) : ''}</span>
      <button
        type="button"
        ref={btnRef}
        class={`audio-speed__btn${large ? ' audio-tool' : ''}`}
        disabled={!range}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={t('audio.speed.label')}
        aria-label={`${t('audio.speed.label')}: ${formatRate(shown)}`}
        data-testid="audio-speed-button"
        onClick={() => setOpen(o => !o)}
      >
        {large ? (
          <>
            <span class="audio-speed__value">{formatRate(shown)}</span>
            <span class="audio-tool__caption">{t('audio.speed.label')}</span>
          </>
        ) : formatRate(shown)}
      </button>
      <Popover
        open={open && options.length > 0}
        anchor={open && btnRef.current ? btnRef.current.getBoundingClientRect() : null}
        onClose={() => setOpen(false)}
        label={t('audio.speed.label')}
        width={232}
        estimatedHeight={options.length * 38 + 72}
        align="center"
        autoFocus
        className="audio-popover audio-speed__menu"
        insideRefs={[btnRef]}
      >
        <label class="audio-speed__slider">
          <span class="audio-speed__slider-value" aria-hidden="true">{formatRate(shown)}</span>
          <input
            type="range"
            min={range?.min ?? 0.5}
            max={range?.max ?? 2}
            step={range?.step ?? SLIDER_STEP}
            value={shown}
            aria-label={t('audio.speed.label')}
            aria-valuetext={formatRate(shown)}
            data-testid="audio-speed-slider"
            onInput={e => {
              const step = range?.step ?? SLIDER_STEP;
              const v = Math.round(parseFloat((e.target as HTMLInputElement).value) / step) * step;
              if (Number.isFinite(v)) audioStore.setPrefs({ rate: Math.round(v * 100) / 100 });
            }}
            onKeyDown={e => { if (e.key === 'Escape') onListKey(e); }}
          />
        </label>
        <ul class="audio-speed__list" role="listbox" aria-label={t('audio.speed.label')} ref={listRef} onKeyDown={onListKey}>
          {options.map(r => (
            <li key={r} role="presentation">
              <button
                type="button"
                role="option"
                aria-selected={Math.abs(r - shown) < 1e-9}
                class={`audio-speed__opt${Math.abs(r - shown) < 1e-9 ? ' audio-speed__opt--on' : ''}`}
                onClick={() => pick(r)}
              >
                {formatRate(r)}
              </button>
            </li>
          ))}
        </ul>
      </Popover>
    </div>
  );
}
