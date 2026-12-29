import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Dialog } from '@bible/ui';
import type { Explore } from '@bible/core/browser';

export interface ClearDialogProps {
  open: boolean;
  /** The badge's name, for the title. */
  name: string;
  summary: Explore.ClearSummary;
  /** Signed in: the clear reaches every device. Signed out: this browser only. */
  signedIn: boolean;
  /** Do the clear; rejects when saving failed (nothing has changed then). */
  onClear: (o: { awards: boolean }) => Promise<void>;
  /** Close without clearing (Keep, Escape, Back) or after a clear. */
  onClose: () => void;
}

/**
 * The confirmation of design section 6: a modal dialog, focus on "Keep my progress", Escape and Back keep.
 * Back is supported by one history entry that is pushed while the dialog is open.
 */
export function ClearDialog({ open, name, summary, signedIn, onClear, onClose }: ClearDialogProps) {
  const { t } = useTranslation();
  const keepRef = useRef<HTMLButtonElement>(null);
  const [awards, setAwards] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pushed = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Open: reset and focus Keep (the dialog itself focuses the first control, which would be the checkbox).
  useLayoutEffect(() => {
    if (!open) return;
    setAwards(false); setBusy(false); setFailed(false);
    keepRef.current?.focus({ preventScroll: true });
  }, [open]);

  // Back closes the dialog: one history entry stays on top while it is open.
  useEffect(() => {
    if (!open) return undefined;
    history.pushState(history.state, '', location.href);
    pushed.current = true;
    const onPop = () => { pushed.current = false; closeRef.current(); };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (pushed.current) { pushed.current = false; history.back(); }
    };
  }, [open]);

  const clear = async () => {
    if (busy) return;
    setBusy(true); setFailed(false);
    try {
      await onClear({ awards: summary.hasAwards && awards });
      onClose();
    } catch {
      setFailed(true); setBusy(false);
    }
  };

  const top = Math.max(0, ...summary.awardedLevels);
  const stays = t(`explore.clear.stays${top >= 3 ? 3 : top === 2 ? 2 : 1}`);

  return (
    <Dialog
      open={open} onClose={onClose} title={t('explore.clear.title', { name })} size="sm" showClose={false} closeOnBackdropPress={false}
      role="alertdialog" className="explore-clear"
      footer={(
        <>
          <button type="button" class="kth-btn kth-btn--primary explore-btn" ref={keepRef} onClick={onClose}>{t('explore.clear.keep')}</button>
          <button type="button" class="kth-btn explore-btn" disabled={busy} onClick={() => void clear()}>{busy ? t('explore.clear.clearing') : t('explore.clear.clear')}</button>
        </>
      )}
    >
      <div class="explore-clear__body">
        <p>{t('explore.clear.removes', { name })}</p>
        <ul>
          <li>{t('explore.clear.steps', { steps: summary.finishedSteps, sections: summary.sectionsTouched })}</li>
          <li>{t('explore.clear.scores')}</li>
          <li>{t('explore.clear.reviews')}</li>
        </ul>
        <p>{t(signedIn ? 'explore.clear.whereAccount' : 'explore.clear.whereBrowser')}</p>
        {signedIn ? <p class="explore-clear__sync">{t('explore.clear.syncNote')}</p> : null}
        {summary.hasAwards ? (
          <>
            <p>{stays}</p>
            <label class="explore-clear__check">
              <input type="checkbox" checked={awards} disabled={busy} onChange={(e) => setAwards((e.currentTarget as HTMLInputElement).checked)} />
              <span>{t('explore.clear.awards')}</span>
            </label>
          </>
        ) : null}
        <p class="explore-clear__error" role="alert">{failed ? t('explore.clear.failed') : ''}</p>
      </div>
    </Dialog>
  );
}
