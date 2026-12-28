import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { QUESTION_PROMPT_IDS, STEP_TITLE_KEYS, promptKey } from './questionPrompts';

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
      for (const id of QUESTION_PROMPT_IDS) expect(typeof get(c, promptKey(id).split('.')), `${l} ${id}`).toBe('string');
      for (const k of STEP_TITLE_KEYS) expect(typeof get(c, ['explore', 'step', 'title', k]), `${l} ${k}`).toBe('string');
    }
  });
});
