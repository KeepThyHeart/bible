import { useTranslation } from 'react-i18next';
import { BottomSheet, Dialog } from '@bible/ui';
import { useIsMobile } from '../../host/useIsMobile';
import { PerfectMark } from './StepMarks';

export interface StepSheetProps {
  title: string;
  best?: number;
  perfect: boolean;
  onPlayAgain: () => void;
  onClose: () => void;
}

/** What a finished step offers: its best score and Play again. */
export function StepSheet({ title, best, perfect, onPlayAgain, onClose }: StepSheetProps) {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const body = (
    <div class="explore-sheet">
      {best !== undefined ? <p class="explore-sheet__best">{t('explore.step.sheet.best', { score: best })} {perfect ? <PerfectMark /> : null}</p> : null}
      <div class="explore-sheet__row">
        <button type="button" class="kth-btn kth-btn--primary" onClick={onPlayAgain}>{t('explore.step.sheet.playAgain')}</button>
        <button type="button" class="kth-btn" onClick={onClose}>{t('explore.step.sheet.close')}</button>
      </div>
    </div>
  );
  return mobile
    ? <BottomSheet open onClose={onClose} title={title} maxHeight="60dvh" className="explore-step-sheet">{body}</BottomSheet>
    : <Dialog open onClose={onClose} title={title} size="sm" showClose={false} className="explore-step-dialog">{body}</Dialog>;
}
