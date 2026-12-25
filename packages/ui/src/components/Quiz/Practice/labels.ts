/** English defaults for the Practice components (task 0284). Apps pass a Partial to override. `{name}` = placeholder. */
import { cx, fillLabel } from '../labels';

export { cx, fillLabel };

export interface PracticeLabels {
  tabQuiz: string;
  tabPractice: string;
  loading: string;
  error: string;
  retry: string;
  noBible: string;
  noItem: string;

  // Top bar
  location: string;
  changeLocation: string;
  bible: string;
  all: string;
  auto: string;
  manual: string;
  /** `{mode}` = Auto or Manual. */
  changeTypes: string;

  // Location pop-up
  whereTitle: string;
  folder: string;
  passages: string;
  wholeBook: string;
  notComplete: string;
  cancel: string;
  done: string;
  close: string;
  complete: string;
  /** `{n}` of `{total}` activities passed in a passage. */
  passedOf: string;
  /** A book in the list: `{n}` of `{total}` passages complete. */
  bookComplete: string;
  /** `{n}` passages selected in the location pop-up. */
  selectedCount: string;
  /** The location pop-up with no passage selected (the whole book). */
  wholeBookNote: string;

  // Question types pop-up
  typesTitle: string;
  autoHint: string;
  manualHint: string;
  activities: string;
  detailLevel: string;
  activityNames: { order: string; odd: string; blanks: string };
  /** Index 0 = whole book, 1 = inside a passage, 2 = inside a verse. */
  levelNames: [string, string, string];
  /** Fill in the blanks difficulty (kept per book). */
  difficulty: string;
  difficultyHint: string;
  difficultyEasy: string;
  difficultyMedium: string;
  difficultyHard: string;

  // Questions
  /** Prompts; `{scope}` = the book title, a passage reference or a verse reference. */
  promptOrderBook: string;
  promptOrderPassage: string;
  promptOrderVerse: string;
  promptGap: string;
  promptOdd: string;
  promptBlanks: string;
  /** "Which passage comes first?" etc. */
  firstPassage: string;
  nextPassage: string;
  firstPart: string;
  nextPart: string;
  firstPhrase: string;
  nextPhrase: string;
  gapBox: string;
  /** `{n}` = the slot size. */
  gapNote: string;
  submit: string;
  notThatOne: string;
  moveMarked: string;
  /** Screen-reader text of a slot card's mark after Submit. */
  inPlace: string;
  outOfPlace: string;
  doneShort: string;
  next: string;
  skip: string;
  /** `{text}` = the card. */
  moveUp: string;
  moveDown: string;
  /** `{n}`, `{total}`. */
  movedTo: string;
  dragHint: string;
  orderFromStart: string;
  fillGap: string;
  useVerses: string;
  useTitles: string;
  correct: string;
  /** `{passage}` = the three's passage, `{odd}` = the odd verse, `{oddPassage}` = its passage. */
  oddRight: string;
  oddWrong: string;
  blanksWrong: string;
  /** `{word}` */
  takeBack: string;
  blank: string;
  /** `{word}` */
  useWord: string;
  wordBank: string;

  // Study
  study: string;
  studyTitle: string;

  // Signed-out notice
  noticeText: string;
  noticeStrong: string;
  /** Appended to the notice only when the app can open the sign-up dialog. */
  noticeSignUp: string;
  createAccount: string;
  notNow: string;
}

export const DEFAULT_PRACTICE_LABELS: PracticeLabels = {
  tabQuiz: 'Quiz',
  tabPractice: 'Practice',
  loading: 'Loading...',
  error: 'Practice could not be loaded.',
  retry: 'Try again',
  noBible: 'Open a Bible to practise.',
  noItem: 'No question can be made here. Try other passages or question types.',

  location: 'Location',
  changeLocation: 'Change location',
  bible: 'Bible',
  all: 'All',
  auto: 'Auto',
  manual: 'Manual',
  changeTypes: 'Change question types. Now: {mode}',

  whereTitle: 'Where to practice',
  folder: 'Folder',
  passages: 'Passages',
  wholeBook: 'Whole book',
  notComplete: 'Not complete',
  cancel: 'Cancel',
  done: 'Done',
  close: 'Close',
  complete: 'Complete',
  passedOf: '{n} of {total}',
  bookComplete: '{n} of {total} complete',
  selectedCount: '{n} selected',
  wholeBookNote: 'Every passage is included. Select some to narrow it down.',

  typesTitle: 'Question types',
  autoHint: 'Mixes every activity at every level.',
  manualHint: 'Pick the activities and levels below.',
  difficulty: 'Difficulty',
  difficultyHint: 'For Fill in the blanks, in this book. Easy uses the best-known verses.',
  difficultyEasy: 'Easy',
  difficultyMedium: 'Medium',
  difficultyHard: 'Hard',
  activities: 'Activities',
  detailLevel: 'Detail level',
  activityNames: { order: 'Put in order', odd: 'Different passage', blanks: 'Fill in the blanks' },
  levelNames: ['Whole book', 'Inside a passage', 'Inside a verse'],

  promptOrderBook: 'Put the passages in order',
  promptOrderPassage: 'Order the parts of {scope}',
  promptOrderVerse: 'Rebuild {scope}',
  promptGap: 'Put these in order: {scope}',
  promptOdd: 'Three of these are from the same passage. Which one is from a different passage?',
  promptBlanks: 'Fill the blanks: {scope}',
  firstPassage: 'Which passage comes first?',
  nextPassage: 'Which passage comes next?',
  firstPart: 'Which part comes first?',
  nextPart: 'Which part comes next?',
  firstPhrase: 'Which phrase comes first?',
  nextPhrase: 'Which phrase comes next?',
  gapBox: 'Put these in order',
  gapNote: 'The next {n} may be out of order.',
  submit: 'Submit',
  notThatOne: 'Not that one.',
  moveMarked: 'Not quite. Move the marked ones.',
  inPlace: 'In place',
  outOfPlace: 'Out of place',
  doneShort: 'Done.',
  next: 'Next',
  skip: 'Skip',
  moveUp: 'Move up: {text}',
  moveDown: 'Move down: {text}',
  movedTo: 'Moved to {n} of {total}',
  dragHint: 'Drag to reorder',
  orderFromStart: 'Order from the start',
  fillGap: 'Fill a gap instead',
  useVerses: 'Use verses',
  useTitles: 'Use titles',
  correct: 'Correct',
  oddRight: 'Correct. The other three are all from {passage}; {odd} is in {oddPassage}.',
  oddWrong: 'Not quite. The other three are all from {passage}; {odd} is in {oddPassage}.',
  blanksWrong: 'Not quite. Select a word to take it back.',
  takeBack: 'Take back: {word}',
  blank: 'Blank',
  useWord: 'Use: {word}',
  wordBank: 'Words',

  study: 'Study this first',
  studyTitle: 'Study',

  noticeText:
    'Your progress is kept only in this browser and can be lost (clearing site data, private windows; Safari after 7 days away).',
  noticeStrong:
    'This browser did not grant lasting storage, so your progress here may be cleared at any time (low disk space, clearing site data, private windows).',
  noticeSignUp: 'Sign up to keep it.',
  createAccount: 'Create account',
  notNow: 'Not now',
};

export function mergePracticeLabels(l?: Partial<PracticeLabels>): PracticeLabels {
  if (!l) return DEFAULT_PRACTICE_LABELS;
  return {
    ...DEFAULT_PRACTICE_LABELS,
    ...l,
    activityNames: { ...DEFAULT_PRACTICE_LABELS.activityNames, ...l.activityNames },
    levelNames: l.levelNames ?? DEFAULT_PRACTICE_LABELS.levelNames,
  };
}

/** Keys of labels that are plain strings (apps translate these one by one). */
export const PRACTICE_STRING_KEYS = (Object.keys(DEFAULT_PRACTICE_LABELS) as Array<keyof PracticeLabels>)
  .filter((k) => typeof DEFAULT_PRACTICE_LABELS[k] === 'string') as Array<Exclude<keyof PracticeLabels, 'activityNames' | 'levelNames'>>;
