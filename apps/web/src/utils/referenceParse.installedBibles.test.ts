/**
 * Installed Bibles' languages feed web reference parsing (task 0244): an
 * English-UI user with a Russian Bible installed can type "Ин 3:16".
 */
import { afterEach, describe, expect, it } from 'vitest';
import { getLocalizer } from '@bible/core/browser';
import { setExtraReferenceLocales } from '../constants';
import { loadInstalledReferenceLocales } from '../i18n';
import { headerBookAliases, parseReference } from './referenceParse';

describe('parseReference with installed Bibles\' languages', () => {
  afterEach(() => setExtraReferenceLocales([]));

  it('English UI + Russian Bible: "Ин 3:16" parses; without the extra it does not', async () => {
    await loadInstalledReferenceLocales(['ru']);
    const en = getLocalizer('en');
    expect(parseReference('Ин 3:16', headerBookAliases(en))).toBeNull();
    setExtraReferenceLocales(['ru']);
    expect(parseReference('Ин 3:16', headerBookAliases(en))).toMatchObject({ book: 43, chapter: 3, verse: 16 });
    // English remains the fallback
    expect(parseReference('John 3:16', headerBookAliases(en))).toMatchObject({ book: 43, chapter: 3, verse: 16 });
  });

  it('Russian UI: "Иоанна 3:16" parses, English still accepted', async () => {
    await loadInstalledReferenceLocales(['ru']);
    const ru = getLocalizer('ru');
    expect(parseReference('Иоанна 3:16', headerBookAliases(ru))).toMatchObject({ book: 43, chapter: 3, verse: 16 });
    expect(parseReference('Rom 8:28', headerBookAliases(ru))).toMatchObject({ book: 45 });
  });
});
