/**
 * The two questions asked before the first sound: "read aloud on this phone?"
 * (speech costs battery; asked once per engine per device) and "download this
 * voice?" (a one-time download of tens of megabytes). On the phone one notice
 * covers both. Nothing is downloaded or played until the reader confirms. When the
 * voice is only for parts of a list the recording lacks, declining plays the rest.
 */

import { useEffect, useRef } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { BottomSheet } from '@bible/ui';
import { audioStore } from '../audioStore';
import { useStore } from '../../../hooks/useStore';
import { useEscapeKey } from '../../../hooks/useEscapeKey';
import { formatBytes } from '@bible/audio';

export function AudioGateDialog() {
  const { t } = useTranslation();
  const gate = useStore(audioStore, () => audioStore.pendingGate);
  const module = useStore(audioStore, () => audioStore.playingModule) ?? '';
  const layout = useStore(audioStore, () => audioStore.layout);
  const primaryRef = useRef<HTMLButtonElement>(null);
  useEscapeKey(!!gate, () => audioStore.cancelGate());

  // Focus the confirming button, and hand focus back to where it was on close.
  useEffect(() => {
    if (!gate) return;
    const before = document.activeElement as HTMLElement | null;
    primaryRef.current?.focus();
    return () => { before?.focus?.(); };
  }, [!!gate]);

  if (!gate) return null;

  const isBattery = gate.kind === 'battery';
  const size = gate.bytes ? formatBytes(gate.bytes) : null;
  const voice = gate.voiceLabel ?? '';
  const confirmLabel = size ? (isBattery ? t('audio.gate.downloadAndPlay') : t('audio.gate.download')) : t('audio.play');

  const body = (
    <div id="audio-gate-body" class="audio-gate__body">
      {gate.partOnly
        ? <p>{isBattery ? t('audio.gate.batteryPartBody', { module }) : t('audio.gate.partBody', { module })}</p>
        : isBattery && <p>{t('audio.gate.batteryBody', { module })}</p>}
      {size && (
        <>
          <p class="audio-gate__size">{t('audio.gate.voiceSize', { engine: gate.engineLabel, voice, size })}</p>
          <p class="audio-gate__hint">{t('audio.gate.downloadHint')}</p>
        </>
      )}
    </div>
  );
  const declineLabel = gate.partOnly ? t('audio.gate.skipPart') : t('audio.action.cancel');
  const actions = (
    <div class="audio-gate__actions">
      <button type="button" class="audio-gate__btn" onClick={() => audioStore.cancelGate()} data-testid="audio-gate-decline">{declineLabel}</button>
      <button type="button" class="audio-gate__btn audio-gate__btn--primary" ref={primaryRef} onClick={() => audioStore.confirmGate()} data-testid="audio-gate-confirm">
        {confirmLabel}
      </button>
    </div>
  );
  const title = <><i class="fa-solid fa-headphones" aria-hidden="true" /> {isBattery ? t('audio.gate.batteryTitle') : t('audio.gate.downloadTitle')}</>;

  // On a phone the shared bottom sheet carries the question; on desktop it is a centred dialog.
  if (layout === 'phone') {
    return (
      <BottomSheet open onClose={() => audioStore.cancelGate()} title={title} labels={{ close: declineLabel }} maxHeight="60dvh" className="audio-gate-sheet">
        <div class="audio-gate audio-gate--sheet" data-testid="audio-gate">
          {body}
          {actions}
        </div>
      </BottomSheet>
    );
  }

  return (
    <div class="settings-panel-overlay audio-gate-overlay" onClick={() => audioStore.cancelGate()}>
      <div
        class="audio-gate"
        role="dialog"
        aria-modal="true"
        aria-labelledby="audio-gate-title"
        aria-describedby="audio-gate-body"
        data-testid="audio-gate"
        onClick={e => e.stopPropagation()}
      >
        <h3 id="audio-gate-title" class="audio-gate__title">{title}</h3>
        {body}
        {actions}
      </div>
    </div>
  );
}
