import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Explore } from '@bible/core/browser';
import { ChoiceList, Feedback, Shell, digitPicker, useQuestionResult } from './shared';
import type { ExploreQuestionProps } from './shared';
import { RichTextView } from './RichText';
import { fillLabel } from './labels';
import { typedAnswerMatches } from './typed';

export type ChoiceQuestionProps = ExploreQuestionProps<Explore.ChoicePlay>;

/**
 * `choice`, `place` and `who_said`. Four (or six) full-width buttons; keys 1-6 or Up/Down + Enter. With
 * `question.mode === 'typed'` there are no choices: the user types one of `question.typed` (case, punctuation,
 * accents and a leading the/a ignored; one slip in words of 5+ letters). A wrong pick or typed answer reveals the
 * right one and the question finishes with `firstTry: false`.
 */
export function ChoiceQuestion({ question, labels, reference, onAnswer, autoFocus, onFeedbackShown, detail }: ChoiceQuestionProps) {
  const typedMode = question.mode === 'typed' && !!question.typed?.length;
  const accepted = typedMode ? question.typed! : [];
  // Whole verses stand marked among the choices: the reference names the right one.
  const rightText = typedMode ? accepted[0]! : question.choiceRefs?.[question.correct] ?? question.choices[question.correct]!;
  const { result, announce, finish, feedbackRef, done } = useQuestionResult(labels, onAnswer, onFeedbackShown);
  const [picked, setPicked] = useState<number | null>(null);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (autoFocus && typedMode) input.current?.focus(); }, [autoFocus, typedMode]);

  const pick = (i: number) => {
    if (done) return;
    setPicked(i);
    const right = i === question.correct;
    finish({ right, firstTry: right, answerText: rightText });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (done || !text.trim()) return;
    const right = typedAnswerMatches(text, accepted);
    finish({ right, firstTry: right, answerText: rightText });
  };

  return (
    <Shell ask={question.ask} question={question} announce={announce} onKeyDown={typedMode ? undefined : digitPicker(question.choices.length, done, pick)}>
      {question.topic && <p className="kth-explore-q__topic" dir="auto">{fillLabel(labels.topicLine, { topic: question.topic })}</p>}
      {question.passage && question.passage.length > 0 && (
        <p className="kth-explore-q__passage" dir="auto"><RichTextView runs={question.passage} gapLabel={labels.blank} /></p>
      )}
      {typedMode ? (
        <form className="kth-explore-q__typed" onSubmit={submit}>
          <label className="kth-explore-q__label">
            {labels.typedAnswer}
            <input
              ref={input}
              className="kth-explore-q__input"
              type="text"
              value={text}
              readOnly={done}
              autoCapitalize="off"
              autoCorrect="off"
              {...({ spellcheck: "false" } as object)}
              autoComplete="off"
              enterKeyHint="done"
              onChange={(e) => setText((e.target as HTMLInputElement).value)}
            />
          </label>
          <button type="submit" className="kth-btn kth-btn--primary" aria-disabled={done || !text.trim() || undefined}>{labels.check}</button>
        </form>
      ) : (
        <ChoiceList labels={labels} options={question.choices.map((text, i) => ({ text, rich: question.choicesRich?.[i], ref: question.choiceRefs?.[i] }))} correct={question.correct} picked={picked} onPick={pick} autoFocus={autoFocus} />
      )}
      {result && <Feedback labels={labels} result={result} why={question.why} explain={question.explain || question.kind === 'topic'} reference={reference} feedbackRef={feedbackRef} verses={detail} />}
    </Shell>
  );
}
