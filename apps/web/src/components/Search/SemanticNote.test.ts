import { describe, it, expect } from 'vitest';
import { englishOnlyNoteText, engineIsLocalFor } from './SemanticNote';

// Task 0244 D2: the site's own (English-only) Ideas engines say so for a non-English query.
const t = ((key: string) => `[${key}]`) as never;

describe('englishOnlyNoteText', () => {
  it('shows the notice for a non-English query on a local engine', () => {
    expect(englishOnlyNoteText('перестань бояться', 'en', true, t)).toBe('[remoteSemantic.note.englishOnly]');
    expect(englishOnlyNoteText('perdoar quem nos ofende', 'pt-BR', true, t)).toBe('[remoteSemantic.note.englishOnly]');
    expect(englishOnlyNoteText('神爱世人', 'zh-Hans', true, t)).toBe('[remoteSemantic.note.englishOnly]');
  });
  it('is silent for English queries', () => {
    expect(englishOnlyNoteText('what does the Bible say about fear', 'es', true, t)).toBeNull();
    expect(englishOnlyNoteText('forgiveness', 'en', true, t)).toBeNull();
  });
  it('is silent in remote mode (the hosted service handles other languages)', () => {
    expect(englishOnlyNoteText('перестань бояться', 'ru', false, t)).toBeNull();
  });
});

describe('engineIsLocalFor', () => {
  it('follows the engine that answered, not the consent setting', () => {
    expect(engineIsLocalFor({ source: 'remote' }, false)).toBe(false);
    expect(engineIsLocalFor({ source: 'server' }, true)).toBe(true);
    expect(engineIsLocalFor({ source: 'browser' }, true)).toBe(true);
    expect(engineIsLocalFor({ source: 'local' }, true)).toBe(true);
  });
  it('treats a remote-mode keyword fallback as not local, a plain keyword answer as local', () => {
    expect(engineIsLocalFor({ source: 'keyword', notice: { kind: 'degraded' } }, true)).toBe(false);
    expect(engineIsLocalFor({ source: 'keyword' }, false)).toBe(true);
  });
  it('falls back to the consent setting with no meta', () => {
    expect(engineIsLocalFor(undefined, false)).toBe(true);
    expect(engineIsLocalFor(undefined, true)).toBe(false);
  });
});
