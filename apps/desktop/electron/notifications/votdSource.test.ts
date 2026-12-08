import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@bible/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@bible/core')>();
  return {
    ...actual,
    VerseOfTheDayService: { fromDefault: () => ({ getToday: () => ({ book: 19, chapter: 23, verse: 1 }) }) },
  };
});

import { loadReferenceLocales } from '@bible/core';
import { createVotdSource } from './votdSource';
import { setMainLocale } from '../services/MainI18n';
import { setMainReferenceNumberingPref } from '../services/mainReferenceNumbering';

const ctx = { fire: { date: '2026-12-04' } } as never;

async function bodyFor() {
  const source = createVotdSource({ getVerseText: () => null });
  const content = await source.render(ctx);
  return content?.body ?? '';
}

describe('votdSource label numbering', () => {
  beforeAll(async () => {
    await loadReferenceLocales(['ru']);
  });
  afterEach(() => {
    setMainLocale('en');
    setMainReferenceNumberingPref('auto');
  });

  it('English UI: KJV numbers', async () => {
    setMainLocale('en');
    expect(await bodyFor()).toMatch(/23:1$/);
  });

  it('Russian UI: KJV Ps 23:1 is labelled 22:1', async () => {
    setMainLocale('ru');
    expect(await bodyFor()).toMatch(/22:1$/);
  });

  it('Russian UI with the KJV preference: KJV numbers', async () => {
    setMainLocale('ru');
    setMainReferenceNumberingPref('kjv');
    expect(await bodyFor()).toMatch(/23:1$/);
  });
});
