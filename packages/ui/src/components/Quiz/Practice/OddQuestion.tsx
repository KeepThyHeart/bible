import { useEffect, useRef } from 'react';
import type { QuizPractice } from '@bible/core/browser';
import { cx, fillLabel } from './labels';
import type { PracticeLabels } from './labels';

export interface OddQuestionProps {
  run: QuizPractice.OddRun;
  labels: PracticeLabels;
  onChange: () => void;
}

/** "Different passage": four verses, one from another passage. References show only after answering. */
export function OddQuestion({ run, labels, onChange }: OddQuestionProps) {
  const { item } = run;
  const firstRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { firstRef.current?.focus({ preventScroll: true }); }, []);
  const args = { passage: item.passageRef, odd: item.oddRef, oddPassage: item.oddPassageRef };
  return (
    <div className="kth-practice__odd">
      {item.options.map((o, i) => {
        const chosen = run.answer === i;
        return (
          <button
            key={i}
            ref={i === 0 ? firstRef : undefined}
            type="button"
            aria-disabled={run.done || undefined}
            className={cx(
              'kth-practice__option',
              run.done && o.odd && 'kth-practice__option--right',
              run.done && chosen && !o.odd && 'kth-practice__option--wrong',
            )}
            onClick={() => { if (!run.done) { run.choose(i); onChange(); } }}
          >
            <span>{o.text}</span>
            {run.done && <span className="kth-practice__line-ref">{o.ref}</span>}
          </button>
        );
      })}
      <p className="kth-practice__result" role="status">
        {run.done ? fillLabel(run.right ? labels.oddRight : labels.oddWrong, args) : ''}
      </p>
    </div>
  );
}
