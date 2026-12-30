import { useState } from 'react';
import type { Explore } from '@bible/core/browser';
import { ChoiceList, Feedback, Shell, digitPicker, useQuestionResult } from './shared';
import type { ExploreQuestionProps } from './shared';

export type OddPlayQuestionProps = ExploreQuestionProps<Explore.OddPlay>;

/**
 * `odd`: four verses, one from elsewhere. Same behavior as `ChoiceQuestion` (keys 1-4, Up/Down + Enter); no reference shows before the
 * answer; after a wrong one all four show.
 */
export function OddPlayQuestion({ question, labels, reference, onAnswer, autoFocus, onFeedbackShown, detail }: OddPlayQuestionProps) {
  const { result, announce, finish, feedbackRef, done } = useQuestionResult(labels, onAnswer, onFeedbackShown);
  const [picked, setPicked] = useState<number | null>(null);
  const odd = question.options[question.correct]!;
  const pick = (i: number) => {
    if (done) return;
    setPicked(i);
    const right = i === question.correct;
    finish({ right, firstTry: right, answerText: odd.ref || odd.text });
  };
  return (
    <Shell ask={question.ask} question={question} announce={announce} onKeyDown={digitPicker(question.options.length, done, pick)}>
      <ChoiceList labels={labels} options={question.options.map((o) => ({ text: o.text, sub: o.ref, rich: o.rich }))} correct={question.correct} picked={picked} onPick={pick} autoFocus={autoFocus} showSub={picked !== null && picked !== question.correct} />
      {result && <Feedback labels={labels} result={result} why={question.why} explain={question.explain} reference={reference} feedbackRef={feedbackRef} verses={detail} />}
    </Shell>
  );
}
