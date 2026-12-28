/**
 * Prompts of the made questions. Question output carries the prompt id and the text found for it by the app
 * (`MakeEnv.prompts`, from the string catalogs); there is no English in the output. `ENGLISH_PROMPTS` is the table
 * the tests use and the list of ids the catalogs need: it is not read by the app.
 */
export type Prompts = (id: string) => string | undefined;

export const LIST_KINDS = ['events', 'thoughts'] as const;

export const ENGLISH_PROMPTS: Readonly<Record<string, string>> = {
  blanks: 'Fill in the missing words.',
  next: 'What comes next?',
  verse_order: 'Put these lines in the order of the passage.',
  pieces: 'Put the pieces of this verse in order.',
  place: 'Which part of the passage is this from?',
  'place.sections': 'Which section is this from?',
  odd: 'Which of these is from another part of the book?',
  'name.person': 'Which name belongs in the gap?',
  'name.place': 'Which place belongs in the gap?',
  'name.people': 'Which people belong in the gap?',
  'name.thing': 'Which word belongs in the gap?',
  'name.typed': 'Type the name that belongs in the gap.',
  number: 'Which number belongs in the gap?',
  'number.typed': 'Type the number that belongs in the gap.',
  who_said: 'Who said this?',
  'tells.events': 'What does this verse tell of?',
  'tells.thoughts': 'Which thought is in this verse?',
  'which_verse.events': 'Which verse tells of this?',
  'which_verse.thoughts': 'Which verse says this?',
  'after.events': 'Which of these happens next?',
  'after.thoughts': 'Which of these comes next?',
  'after2.events': 'Which of these happens two steps after this?',
  'after2.thoughts': 'Which of these comes two steps after this?',
  'before.events': 'Which of these happens just before this?',
  'before.thoughts': 'Which of these comes just before this?',
  'first.events': 'Which of these happens first?',
  'first.thoughts': 'Which of these comes first in the passage?',
  'last.events': 'Which of these happens last?',
  'last.thoughts': 'Which of these comes last in the passage?',
  'order.events': 'Put these in order.',
  'order.thoughts': 'Put these in the order of the passage.',
};

/** A lookup over a plain table. */
export const promptsFrom = (table: Readonly<Record<string, string>>): Prompts => (id) => table[id];
