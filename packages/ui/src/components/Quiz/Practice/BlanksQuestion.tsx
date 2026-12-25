import type { QuizPractice } from '@bible/core/browser';
import { cx, fillLabel } from './labels';
import type { PracticeLabels } from './labels';

export interface BlanksQuestionProps {
  run: QuizPractice.BlanksRun;
  labels: PracticeLabels;
  onChange: () => void;
}

/** "Fill in the blanks": tap words from the bank; tap a filled blank to take its word back. */
export function BlanksQuestion({ run, labels, onChange }: BlanksQuestionProps) {
  const { item } = run;
  const status = run.done ? labels.correct : run.full ? labels.blanksWrong : '';
  return (
    <div className="kth-practice__blanks">
      <p className="kth-practice__verse-text">
        {item.tokens.map((t, i) => {
          if ('text' in t) return <span key={i}>{t.text}</span>;
          const word = run.wordAt(t.blank);
          if (word === null) return <span key={i} className="kth-practice__blank" role="img" aria-label={labels.blank} />;
          return (
            <button
              key={i}
              type="button"
              className={cx('kth-practice__blank', 'kth-practice__blank--filled', run.isRight(t.blank) ? 'kth-practice__blank--right' : 'kth-practice__blank--wrong')}
              aria-label={fillLabel(labels.takeBack, { word })}
              aria-disabled={run.done || undefined}
              onClick={() => { if (run.clear(t.blank)) onChange(); }}
            >
              {word}
            </button>
          );
        })}
      </p>
      {!run.done && (
        <div className="kth-practice__bank" role="group" aria-label={labels.wordBank}>
          {run.available().map((i) => (
            <button key={i} type="button" className="kth-practice__word" onClick={() => { if (run.use(i)) onChange(); }}>
              {item.bank[i]}
            </button>
          ))}
        </div>
      )}
      <p className="kth-practice__result" role="status">{status}</p>
    </div>
  );
}
