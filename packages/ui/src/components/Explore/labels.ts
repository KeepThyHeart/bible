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
  /** Verdict when the answer ended right after a wrong try (amber check). */
  correctAfterMiss: string;
  /** Line under that verdict: the words that needed another try are marked. */
  missedWords: string;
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

  // blanks with first letters
  /** Names the group of letter buttons. */
  letters: string;
  /** `{letter}`: the name of a letter button. */
  useLetter: string;
  /** `{letter}`: announced and shown after a wrong letter. */
  wrongLetter: string;

  // topic
  /** `{topic}` */
  topicLine: string;

  // slips
  /** Names the board where the loose slips lie. */
  slipBoard: string;
  /** Names the line of placed slips. */
  slipLine: string;
  /** Shown in the empty line. */
  slipHint: string;
  /** `{text}`: the name of a loose slip. */
  placeSlip: string;
  /** `{text}`, `{n}`, `{total}`: the name of a placed slip. */
  placedSlip: string;
  /** `{text}`: buttons for the chosen placed slip. */
  slipEarlier: string;
  slipLater: string;
  slipBack: string;
  scatter: string;
  scattered: string;
  /** Closes the empty places on the board. */
  tidy: string;
  tidied: string;

  // sort
  /** `{n}`, `{total}`: which card is on top. */
  sortOf: string;
  /** Names the buttons of the parts. */
  sortParts: string;
  /** `{text}`, `{part}`: a card was put down. */
  sortPut: string;
  /** `{text}`: the card that follows. */
  sortNext: string;
  /** All cards lie under their parts: what can be done now. */
  sortReady: string;
  /** `{text}`, `{part}`: the name of a placed card. */
  sortTakeBack: string;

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
  /** Screen reader text on a card that has to move: `{next}` (first card after the gap), `{previous}`, or both. */
  belongsFirst: string;
  belongsLast: string;
  belongsBetween: string;
}

export const DEFAULT_EXPLORE_QUESTION_LABELS: ExploreQuestionLabels = {
  right: 'Correct',
  notQuite: 'Not quite',
  correctAfterMiss: 'Correct',
  missedWords: 'The marked words took another try.',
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

  letters: 'First letters',
  useLetter: 'Letter {letter}',
  wrongLetter: 'Not {letter}. Try again.',

  topicLine: 'Topic: {topic}',

  slipBoard: 'Slips of paper',
  slipLine: 'The verse so far',
  slipHint: 'Tap the slips in order.',
  placeSlip: 'Place: {text}',
  placedSlip: '{text}, {n} of {total}',
  slipEarlier: 'Move earlier: {text}',
  slipLater: 'Move later: {text}',
  slipBack: 'Take back: {text}',
  scatter: 'Scatter again',
  scattered: 'All slips are back on the board.',
  tidy: 'Tidy up',
  tidied: 'The gaps are closed.',

  sortOf: 'Card {n} of {total}',
  sortParts: 'Parts',
  sortPut: '{text}: {part}.',
  sortNext: 'Next: {text}',
  sortReady: 'Tap a card to move it, or check.',
  sortTakeBack: '{text}, in {part}. Move it.',

  moveUp: 'Move up: {text}',
  moveDown: 'Move down: {text}',
  movedTo: 'Moved to {n} of {total}',
  dragHint: 'Tap the arrows, or hold a card and drag it.',
  showWhole: 'Show whole',
  showLess: 'Show less',
  yourOrder: 'Your order',
  inPlace: 'In place',
  outOfPlace: 'Out of place',
  belongsFirst: 'Belongs first, before {next}',
  belongsLast: 'Belongs last, after {previous}',
  belongsBetween: 'Belongs between {previous} and {next}',
};

export function mergeExploreQuestionLabels(l?: Partial<ExploreQuestionLabels>): ExploreQuestionLabels {
  return l ? { ...DEFAULT_EXPLORE_QUESTION_LABELS, ...l } : DEFAULT_EXPLORE_QUESTION_LABELS;
}

export const EXPLORE_QUESTION_LABEL_KEYS = Object.keys(DEFAULT_EXPLORE_QUESTION_LABELS) as Array<keyof ExploreQuestionLabels>;
