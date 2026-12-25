import { useEffect, useState } from 'react';
import type { QuizPractice } from '@bible/core/browser';
import { Dialog } from '../../Dialog';
import { cx } from './labels';
import type { PracticeLabels } from './labels';

type ActivityId = QuizPractice.ActivityId;
type DetailLevel = QuizPractice.DetailLevel;
type Difficulty = QuizPractice.Difficulty;
const DIFFS: Difficulty[] = ['easy', 'medium', 'hard'];
const ACTS: ActivityId[] = ['order', 'odd', 'blanks'];
const LEVELS: DetailLevel[] = [0, 1, 2];

export interface TypesValue {
  auto: boolean;
  activities: ActivityId[];
  levels: DetailLevel[];
  /** Fill in the blanks difficulty for the current book (independent of Auto/Manual). */
  difficulty: Difficulty;
}

export interface TypesDialogProps {
  open: boolean;
  value: TypesValue;
  onCancel: () => void;
  onDone: (v: TypesValue) => void;
  labels: PracticeLabels;
}

/**
 * "Question types": two cards, Auto (every activity at every level) and Manual, and below them, always visible,
 * the activities and detail levels (greyed under Auto; touching one switches to Manual). One stays checked per group.
 */
export function TypesDialog({ open, value, onCancel, onDone, labels }: TypesDialogProps) {
  const [draft, setDraft] = useState<TypesValue>(value);
  useEffect(() => { if (open) setDraft(value); }, [open]); // only when it opens

  const toggle = <T,>(list: T[], all: T[], x: T): T[] => (list.includes(x) ? list.filter((y) => y !== x) : all.filter((y) => y === x || list.includes(y)));
  const pickAct = (a: ActivityId) => {
    const next = toggle(draft.activities, ACTS, a);
    if (next.length) setDraft({ ...draft, auto: false, activities: next });
  };
  const pickLevel = (l: DetailLevel) => {
    const next = toggle(draft.levels, LEVELS, l);
    if (next.length) setDraft({ ...draft, auto: false, levels: next });
  };

  const diffName = (d: Difficulty) => (d === 'easy' ? labels.difficultyEasy : d === 'hard' ? labels.difficultyHard : labels.difficultyMedium);

  const card = (auto: boolean, name: string, hint: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={draft.auto === auto}
      className={cx('kth-practice__mode-card', draft.auto === auto && 'kth-practice__mode-card--on')}
      onClick={() => setDraft({ ...draft, auto })}
    >
      <span className="kth-practice__mark" aria-hidden="true">{draft.auto === auto ? '✓' : ''}</span>
      <span className="kth-practice__mode-text">
        <strong>{name}</strong>
        <span className="kth-practice__muted">{hint}</span>
      </span>
    </button>
  );
  const chip = (on: boolean, text: string, onClick: () => void) => (
    <button type="button" aria-pressed={on} className={cx('kth-practice__chip', on && 'kth-practice__chip--on')} onClick={onClick}>
      <span aria-hidden="true">{on ? '✓ ' : ''}</span>{text}
    </button>
  );

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={labels.typesTitle}
      labels={{ close: labels.close }}
      showClose={false}
      footer={(
        <>
          <button type="button" className="kth-btn" onClick={onCancel}>{labels.cancel}</button>
          <button type="button" className="kth-btn kth-btn--primary" onClick={() => onDone(draft)}>{labels.done}</button>
        </>
      )}
    >
      <div className="kth-practice__dialog-body">
        <div role="radiogroup" aria-label={labels.typesTitle} className="kth-practice__mode-cards">
          {card(true, labels.auto, labels.autoHint)}
          {card(false, labels.manual, labels.manualHint)}
        </div>
        <div className={cx('kth-practice__options', draft.auto && 'kth-practice__options--muted')}>
          <strong id="kth-practice-acts">{labels.activities}</strong>
          <div role="group" aria-labelledby="kth-practice-acts" className="kth-practice__chips">
            {ACTS.map((a) => <span key={a}>{chip(draft.activities.includes(a), labels.activityNames[a], () => pickAct(a))}</span>)}
          </div>
          <strong id="kth-practice-levels">{labels.detailLevel}</strong>
          <div role="group" aria-labelledby="kth-practice-levels" className="kth-practice__chips">
            {LEVELS.map((l) => <span key={l}>{chip(draft.levels.includes(l), labels.levelNames[l], () => pickLevel(l))}</span>)}
          </div>
        </div>
        <div className="kth-practice__options">
          <strong id="kth-practice-difficulty">{labels.difficulty}</strong>
          <span className="kth-practice__muted" id="kth-practice-difficulty-hint">{labels.difficultyHint}</span>
          <div role="radiogroup" aria-labelledby="kth-practice-difficulty" aria-describedby="kth-practice-difficulty-hint" className="kth-practice__chips">
            {DIFFS.map((d) => (
              <span key={d}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={draft.difficulty === d}
                  className={cx('kth-practice__chip', draft.difficulty === d && 'kth-practice__chip--on')}
                  onClick={() => setDraft({ ...draft, difficulty: d })}
                >
                  <span aria-hidden="true">{draft.difficulty === d ? '✓ ' : ''}</span>{diffName(d)}
                </button>
              </span>
            ))}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
