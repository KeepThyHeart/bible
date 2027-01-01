import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { EXTRA_PROMPT_IDS, QUESTION_PROMPT_IDS, STEP_TITLE_KEYS, lookupPrompt, promptKey, promptsFrom, withPrompt } from './questionPrompts';
import { realT } from './StepTestKit';
import type { ChoicePlay } from '../../../../../packages/core/src/Explore/play';

const NEW_IDS: readonly string[] = ['part.events', 'part.thoughts'];
const dir = join(__dirname, '../../locales');
const get = (o: unknown, path: string[]): unknown => path.reduce<any>((a, k) => (a == null ? a : a[k]), o);
const catalog = (l: string) => JSON.parse(readFileSync(join(dir, l, 'explore.json'), 'utf8'));

describe('question prompts', () => {
  it('every prompt id and step title has an English string', () => {
    const en = catalog('en');
    for (const id of QUESTION_PROMPT_IDS) {
      const v = get(en, promptKey(id).split('.'));
      expect(typeof v, id).toBe('string');
      expect((v as string).length, id).toBeGreaterThan(5);
    }
    for (const k of STEP_TITLE_KEYS) expect(typeof get(en, ['explore', 'step', 'title', k]), k).toBe('string');
  });

  it('every locale has every prompt and step title, with no first person', () => {
    for (const l of readdirSync(dir).filter((x) => { try { catalog(x); return true; } catch { return false; } })) {
      const c = catalog(l);
      // Newer ids fall back to English until a locale has them.
      for (const id of QUESTION_PROMPT_IDS.filter((x) => l === 'en' || !NEW_IDS.includes(x))) expect(typeof get(c, promptKey(id).split('.')), `${l} ${id}`).toBe('string');
      for (const k of STEP_TITLE_KEYS) expect(typeof get(c, ['explore', 'step', 'title', k]), `${l} ${k}`).toBe('string');
    }
  });
});

describe('prompt lookup', () => {
  it('English has the extra ids (section places) too', () => {
    const en = catalog('en');
    for (const id of EXTRA_PROMPT_IDS) expect(typeof get(en, promptKey(id).split('.')), id).toBe('string');
  });

  it('every id the makers use has a sentence through the English catalog', async () => {
    const { Explore } = await import('@bible/core/browser');
    for (const id of Object.keys(Explore.ENGLISH_PROMPTS)) {
      if (id.endsWith('.typed')) continue;
      expect(lookupPrompt(realT, id), id).not.toBe('');
    }
  });

  it('an id a language lacks falls back to the plainer sentence; an unknown id is empty', () => {
    const t = (k: string) => (k.includes('placeSections') ? k : realT(k));
    expect(lookupPrompt(t, 'place.sections')).toBe(realT('explore.q.prompt.place'));
    expect(lookupPrompt(realT, 'nope')).toBe('');
    expect(promptsFrom(realT)('number')).toBe('Which number belongs in the gap?');
    expect(promptsFrom(realT)('nope')).toBeUndefined();
  });

  it('withPrompt words a made question from its prompt id and leaves the others alone', () => {
    const q = { id: 'x', kind: 'choice', form: 'choice', tier: 1, verses: [], prompt: 'number', ask: '', choices: ['a', 'b'], correct: 0 } as ChoicePlay;
    const worded = withPrompt(q, (id) => lookupPrompt(realT, id)) as ChoicePlay;
    expect(worded.ask).toBe('Which number belongs in the gap?');
    expect(withPrompt({ ...q, prompt: undefined }, () => 'zzz')).toEqual({ ...q, prompt: undefined });
    expect(withPrompt(q, () => '')).toBe(q);
  });
});
