/**
 * Strings of the Explore question components. Every visible or announced string comes in through this
 * object (the page passes translated text); nothing is hard-coded in the components. `{name}` = placeholder.
 */
import { fillLabel } from '../Quiz/labels';

export { fillLabel };

export interface ExploreQuestionLabels {
  // Feedback (all forms)
  /** Heading of the feedback block after a right answer. */
  right: string;
  /** Heading after a wrong one. */
  notQuite: string;
  /** Visible line under "Not quite": `{answer}`. */
  answerLine: string;
  /** Live announcement after a right answer. */
  announceRight: string;
  /** Live announcement after a wrong one: `{answer}`. */
  announceWrong: string;
  /** Screen-reader mark on the right button, row or word. */
  markRight: string;
  /** Screen-reader mark on the user's wrong pick or row. */
  markWrong: string;
  /** Names the choices group (choice, odd, statement). */
  choices: string;
  check: string;

  // choice (typed form)
  /** Label of the text input. */
  typedAnswer: string;

  // statement
  trueLabel: string;
  falseLabel: string;
  /** Single letter that picks True; empty or longer than one character disables the letter keys. */
  trueKey: string;
  falseKey: string;

  // match
  /** Names the chips group. */
  chips: string;
  /** Row not filled yet (screen readers). */
  emptyRow: string;
  /** `{left}`, `{right}`: the name of a filled row. */
  filledRow: string;
  /** `{text}`: names a chip. */
  useChip: string;
  /** `{text}`: names a filled row's take-back action. */
  takeBack: string;
  /** `{left}`, `{right}`: a pair in the answer list. */
  pairLine: string;

  // blanks
  /** An empty blank in the verse. */
  blank: string;
  /** `{word}`: a filled bank blank (take it back). */
  takeBackWord: string;
  /** `{word}`: a bank word. */
  useWord: string;
  wordBank: string;
  /** `{n}`, `{total}`: label of the one-at-a-time input. */
  wordOf: string;
  /** `{letter}`: first-letter hint. */
  startsWith: string;

  // sequence
  /** `{text}` */
  moveUp: string;
  moveDown: string;
  /** `{n}`, `{total}` */
  movedTo: string;
  dragHint: string;
  /** The button that opens a long item that is shown shortened, and closes it again. */
  showWhole: string;
  showLess: string;
  /** Names the list. */
  yourOrder: string;
  inPlace: string;
  outOfPlace: string;
}

export const DEFAULT_EXPLORE_QUESTION_LABELS: ExploreQuestionLabels = {
  right: 'Right',
  notQuite: 'Not quite',
  answerLine: 'The answer: {answer}',
  announceRight: 'Right',
  announceWrong: 'Not quite. The answer is {answer}.',
  markRight: 'Right answer',
  markWrong: 'Your answer',
  choices: 'Choices',
  check: 'Check',

  typedAnswer: 'Your answer',

  trueLabel: 'True',
  falseLabel: 'False',
  trueKey: 'T',
  falseKey: 'F',

  chips: 'Pick one for the open row',
  emptyRow: 'Empty',
  filledRow: '{left}: {right}',
  useChip: 'Use: {text}',
  takeBack: 'Take back: {text}',
  pairLine: '{left}: {right}',

  blank: 'Blank',
  takeBackWord: 'Take back: {word}',
  useWord: 'Use: {word}',
  wordBank: 'Words',
  wordOf: 'Word {n} of {total}',
  startsWith: 'Starts with {letter}',

  moveUp: 'Move up: {text}',
  moveDown: 'Move down: {text}',
  movedTo: 'Moved to {n} of {total}',
  dragHint: 'Drag to reorder',
  showWhole: 'Show whole',
  showLess: 'Show less',
  yourOrder: 'Your order',
  inPlace: 'In place',
  outOfPlace: 'Out of place',
};

export function mergeExploreQuestionLabels(l?: Partial<ExploreQuestionLabels>): ExploreQuestionLabels {
  return l ? { ...DEFAULT_EXPLORE_QUESTION_LABELS, ...l } : DEFAULT_EXPLORE_QUESTION_LABELS;
}

export const EXPLORE_QUESTION_LABEL_KEYS = Object.keys(DEFAULT_EXPLORE_QUESTION_LABELS) as Array<keyof ExploreQuestionLabels>;
