import { Explore } from '@bible/core/browser';
import {
  ChoiceQuestion, MatchQuestion, OddPlayQuestion, SequenceQuestion, SlipsQuestion, SortQuestion, StatementQuestion, TapBlanksQuestion, TypedBlanksQuestion,
} from '@bible/ui';
import type { ExploreQuestionLabels } from '@bible/ui';
import { useQuestionPrompt, withPrompt } from './questionPrompts';
import { exposeProbe } from './probe';

export interface StepQuestionProps {
  question: Explore.PlayQuestion;
  labels: ExploreQuestionLabels;
  reference?: string;
  seed: number;
  onAnswer: (a: Explore.PlayAnswer) => void;
  onFeedbackShown?: (el: HTMLElement | null) => void;
  /** Verses behind the answer (text and reference), shown by the component after a wrong answer. */
  detail?: Explore.ShownVerse[];
  /** Default true; a review leaves the first question unfocused. */
  autoFocus?: boolean;
}

/** A question without its words (a content gap): the page shows a message instead of an empty control. */
export function questionIsBlank(q: Explore.PlayQuestion): boolean {
  // A made question may carry only the id of its prompt: the page words it from the app's strings.
  const asks = (ask: string) => !!ask.trim() || !!q.prompt;
  switch (q.form) {
    case 'choice':
      return !asks(q.ask) || (q.mode !== 'typed' && q.choices.length < 2) || (q.mode === 'typed' && !(q.typed?.length))
        || (q.kind === 'topic' && (!q.topic?.trim() || q.choices.length < 2));
    case 'statement': return !q.say.trim();
    case 'sequence': return !asks(q.ask) || q.items.length < 2;
    case 'match': return !asks(q.ask) || q.pairs.length < 2;
    case 'blanks': return q.tokens.length === 0 || q.blanks.length === 0 || ((q.help === 'tap' || q.help === 'more') && !q.letters?.length);
    case 'odd': return !asks(q.ask) || q.options.length < 2;
    case 'slips': return !asks(q.ask) || q.slips.length < 2;
    case 'sort': return !asks(q.ask) || q.bins.length < 2 || q.items.length < 2;
  }
}

/** The component for a question's form. Key it by the question's id and how many were answered before. */
export function StepQuestion({ question: made, labels, reference, seed, onAnswer, onFeedbackShown, detail, autoFocus = true }: StepQuestionProps) {
  const prompt = useQuestionPrompt();
  const question = withPrompt(made, prompt);
  exposeProbe(question);
  const common = {
    labels, onAnswer, autoFocus,
    ...(onFeedbackShown ? { onFeedbackShown } : {}),
    ...(reference ? { reference } : {}),
    ...(detail && question.form !== 'blanks' && question.form !== 'slips' && question.form !== 'sort' ? { detail } : {}),
  };
  switch (question.form) {
    case 'choice': return <ChoiceQuestion question={question} {...common} />;
    case 'statement': return <StatementQuestion question={question} {...common} />;
    case 'sequence': return <SequenceQuestion question={question} {...common} />;
    case 'match': return <MatchQuestion question={question} seed={seed} {...common} />;
    case 'blanks': return (question.help === 'tap' || question.help === 'more') && question.letters?.length ? <TapBlanksQuestion question={question} {...common} /> : <TypedBlanksQuestion question={question} {...common} />;
    case 'odd': return <OddPlayQuestion question={question} {...common} />;
    case 'sort': return <SortQuestion question={question} {...common} />;
    case 'slips': return <SlipsQuestion question={question} seed={seed} {...common} />;
  }
}
