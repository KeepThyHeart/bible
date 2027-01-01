/**
 * Prompts of the made questions. Question output carries the prompt id and the text found for it by the app
 * (`MakeEnv.prompts`, from the string catalogs); there is no English in the output. `ENGLISH_PROMPTS` is the table
 * the tests use and the list of ids the catalogs need: it is not read by the app.
 */
export type Prompts = (id: string) => string | undefined;

export const LIST_KINDS = ['events', 'thoughts'] as const;

export const ENGLISH_PROMPTS: Readonly<Record<string, string>> = {
  blanks: 'Fill in the blanks.',
  slips: 'Put this verse back together.',
  topic: 'Which verse has to do most closely with the following topic?',
  furthest: 'Which verse is furthest from the rest in the Bible?',
  verse_order: 'Put these verses in order.',
  'order.events': 'Put these in order.',
  'order.thoughts': 'Put these in the order of the passage.',
  match: 'Match the following.',
  who_said: 'Who said this?',
  place: 'Which part of the passage is this from?',
  'place.sections': 'Which section is this from?',
  'part.events': 'Which part does this belong to?',
  'part.thoughts': 'Which part does this belong to?',
  'sort.events': 'Which part does each of these belong to?',
  'sort.thoughts': 'Which part does each of these belong to?',
  'sort.verses': 'Which part is each verse from?',
  number: 'Which number belongs in the gap?',
  'number.typed': 'Type the number that belongs in the gap.',
};

/** A lookup over a plain table. */
export const promptsFrom = (table: Readonly<Record<string, string>>): Prompts => (id) => table[id];
