import type { QuizPractice } from '@bible/core/browser';
import { Dialog } from '../../Dialog';
import type { PracticeLabels } from './labels';

export interface StudyDialogProps {
  open: boolean;
  rows: QuizPractice.StudyRow[];
  onClose: () => void;
  labels: PracticeLabels;
}

/** The reference material for the current question (chapter/verse references and text). */
export function StudyDialog({ open, rows, onClose, labels }: StudyDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={labels.studyTitle}
      labels={{ close: labels.close }}
      showClose={false}
      footer={<button type="button" className="kth-btn kth-btn--primary" onClick={onClose}>{labels.close}</button>}
    >
      <dl className="kth-practice__study">
        {rows.map((r, i) => (
          <div key={i} className="kth-practice__study-row">
            <dt>{r.label}</dt>
            <dd>{r.text}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
