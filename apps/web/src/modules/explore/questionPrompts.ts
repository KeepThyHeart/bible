import { useCallback } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import type { Explore } from '@bible/core/browser';

/**
 * The `prompt` ids the question makers output (design-content section 2). Each is a whole sentence in the
 * app's string catalogs under `explore.q.prompt.*` ('name.person' is `explore.q.prompt.name.person`), so every
 * language words it freely. Lists have an `events` and a `thoughts` form.
 */
export const QUESTION_PROMPT_IDS = [
  'blanks', 'next', 'verse_order', 'pieces', 'place', 'odd',
  'name.person', 'name.place', 'name.people', 'name.thing', 'number', 'who_said',
  'tells.events', 'tells.thoughts', 'which_verse.events', 'which_verse.thoughts',
  'after.events', 'after.thoughts', 'before.events', 'before.thoughts',
  'first.events', 'first.thoughts', 'last.events', 'last.thoughts',
  'order.events', 'order.thoughts',
] as const;
export type QuestionPromptId = (typeof QUESTION_PROMPT_IDS)[number];

/** Ids of the badge reviews and the two-steps-after question; a language without them shows the plainer sentence of `PROMPT_FALLBACK`. */
export const EXTRA_PROMPT_IDS = ['place.sections', 'after2.events', 'after2.thoughts'] as const;
export const PROMPT_FALLBACK: Readonly<Record<string, string>> = {
  'place.sections': 'place', 'after2.events': 'after.events', 'after2.thoughts': 'after.thoughts',
};

/** Titles of the later steps, `explore.step.title.<key>`. */
export const STEP_TITLE_KEYS = ['order', 'orderThoughts', 'closer', 'names', 'connect', 'help', 'memory', 'check'] as const;
export const stepTitleKey = (key: string): string => `explore.step.title.${key}`;

/** `place.sections` is `placeSections` in the catalogs (`place` is a sentence, so it cannot also hold a group). */
export const promptKey = (id: string): string => `explore.q.prompt.${id === 'place.sections' ? 'placeSections' : id}`;

type T = (key: string) => unknown;

/** The sentence for a prompt id through a translate function; '' for an id nobody knows. Ids of `EXTRA_PROMPT_IDS` fall back to their plainer sentence. */
export function lookupPrompt(t: T, id: string): string {
  const known = (QUESTION_PROMPT_IDS as readonly string[]).includes(id) || (EXTRA_PROMPT_IDS as readonly string[]).includes(id);
  if (!known) return '';
  for (const k of [id, PROMPT_FALLBACK[id]]) {
    if (!k) continue;
    const key = promptKey(k);
    const v = t(key);
    if (typeof v === 'string' && v !== key && v) return v;
  }
  return '';
}

/** Prompt texts for the question makers (`MakeEnv.prompts`): read at the time a question is made, in the language then in use. */
export function promptsFrom(t: T): Explore.Prompts {
  return (id) => lookupPrompt(t, id) || undefined;
}

/** The sentence for a prompt id in the language in use; '' for an id that is not known. */
export function useQuestionPrompt(): (promptId: string) => string;
export function useQuestionPrompt(promptId: string): string;
export function useQuestionPrompt(promptId?: string): string | ((promptId: string) => string) {
  const { t } = useTranslation();
  const prompt = useCallback((id: string): string => lookupPrompt(t as unknown as T, id), [t]);
  return promptId === undefined ? prompt : prompt(promptId);
}

/**
 * The question with its `ask` taken from its prompt id in the language in use (a maker wrote the text of the
 * language of the moment it was made; this follows a change of language). The question as it is when nothing is found.
 */
export function withPrompt(q: Explore.PlayQuestion, prompt: (id: string) => string): Explore.PlayQuestion {
  if (!q.prompt) return q;
  const text = prompt(q.prompt);
  if (!text) return q;
  switch (q.form) {
    case 'choice': case 'sequence': case 'match': case 'odd': return q.ask === text ? q : { ...q, ask: text };
    case 'blanks': return q.ask === text ? q : { ...q, ask: text };
    default: return q;
  }
}
