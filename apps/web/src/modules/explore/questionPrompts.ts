import { useCallback } from 'preact/hooks';
import { useTranslation } from 'react-i18next';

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

/** Titles of the later steps, `explore.step.title.<key>`. */
export const STEP_TITLE_KEYS = ['order', 'orderThoughts', 'closer', 'names', 'connect', 'help', 'memory', 'check'] as const;

export const promptKey = (id: string): string => `explore.q.prompt.${id}`;

/** The sentence for a prompt id in the language in use; '' for an id that is not known. */
export function useQuestionPrompt(): (promptId: string) => string;
export function useQuestionPrompt(promptId: string): string;
export function useQuestionPrompt(promptId?: string): string | ((promptId: string) => string) {
  const { t } = useTranslation();
  const prompt = useCallback((id: string): string => {
    if (!(QUESTION_PROMPT_IDS as readonly string[]).includes(id)) return '';
    const key = promptKey(id);
    const v = t(key);
    return typeof v === 'string' && v !== key ? v : '';
  }, [t]);
  return promptId === undefined ? prompt : prompt(promptId);
}
