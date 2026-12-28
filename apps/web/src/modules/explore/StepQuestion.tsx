import { Explore } from '@bible/core/browser';
import {
  ChoiceQuestion, MatchQuestion, OddPlayQuestion, SequenceQuestion, StatementQuestion, TypedBlanksQuestion,
} from '@bible/ui';
import type { ExploreQuestionLabels } from '@bible/ui';
import { useQuestionPrompt, withPrompt } from './questionPrompts';

export interface StepQuestionProps {
  question: Explore.PlayQuestion;
  labels: ExploreQuestionLabels;
  reference?: string;
  seed: number;
  onAnswer: (a: Explore.PlayAnswer) => void;
  onFeedbackShown: (el: HTMLElement | null) => void;
}

/** A question without its words (a content gap): the page shows a message instead of an empty control. */
export function questionIsBlank(q: Explore.PlayQuestion): boolean {
  // A made question may carry only the id of its prompt: the page words it from the app's strings.
  const asks = (ask: string) => !!ask.trim() || !!q.prompt;
  switch (q.form) {
    case 'choice': return !asks(q.ask) || (q.mode !== 'typed' && q.choices.length < 2) || (q.mode === 'typed' && !(q.typed?.length));
    case 'statement': return !q.say.trim();
    case 'sequence': return !asks(q.ask) || q.items.length < 2;
    case 'match': return !asks(q.ask) || q.pairs.length < 2;
    case 'blanks': return q.tokens.length === 0 || q.blanks.length === 0;
    case 'odd': return !asks(q.ask) || q.options.length < 2;
  }
}

/** The component for a question's form. Key it by the question's id and how many were answered before. */
export function StepQuestion({ question: made, labels, reference, seed, onAnswer, onFeedbackShown }: StepQuestionProps) {
  const prompt = useQuestionPrompt();
  const question = withPrompt(made, prompt);
  // Browser checks set `__exploreProbe` to read the question being asked.
  if (typeof window !== 'undefined' && (window as unknown as { __exploreProbe?: boolean }).__exploreProbe) (window as unknown as { __exploreQ?: unknown }).__exploreQ = question;
  const common = { labels, onAnswer, onFeedbackShown, autoFocus: true, ...(reference ? { reference } : {}) };
  switch (question.form) {
    case 'choice': return <ChoiceQuestion question={question} {...common} />;
    case 'statement': return <StatementQuestion question={question} {...common} />;
    case 'sequence': return <SequenceQuestion question={question} {...common} />;
    case 'match': return <MatchQuestion question={question} seed={seed} {...common} />;
    case 'blanks': return <TypedBlanksQuestion question={question} {...common} />;
    case 'odd': return <OddPlayQuestion question={question} {...common} />;
  }
}
