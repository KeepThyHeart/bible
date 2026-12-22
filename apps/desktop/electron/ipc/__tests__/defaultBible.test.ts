/**
 * Tests for the default-Bible rule both processes share.
 *
 * Modules install separately, so KJV may be absent. The rule has to prefer
 * the reader's own translation, then KJV, then whatever is installed - and
 * must never hand back a Bible that is not in the list.
 */
import { describe, it, expect } from 'vitest';
import { pickDefaultBible, PREFERRED_DEFAULT_BIBLE } from '../defaultBible';

const KJV = { abbreviation: 'KJV' };
const ASV = { abbreviation: 'ASV' };
const WEB = { abbreviation: 'WEB' };

describe('pickDefaultBible', () => {
  it('prefers KJV when it is installed', () => {
    expect(PREFERRED_DEFAULT_BIBLE).toBe('KJV');
    expect(pickDefaultBible([ASV, KJV, WEB])).toBe('KJV');
  });

  it('falls back to the first installed Bible when KJV is not installed', () => {
    expect(pickDefaultBible([ASV, WEB])).toBe('ASV');
  });

  it('uses the preferred translation when it is installed', () => {
    expect(pickDefaultBible([KJV, ASV, WEB], 'WEB')).toBe('WEB');
  });

  it('ignores a preferred translation that is not installed', () => {
    expect(pickDefaultBible([KJV, ASV], 'NIV')).toBe('KJV');
    expect(pickDefaultBible([ASV, WEB], 'KJV')).toBe('ASV');
  });

  it('matches without regard to case and answers with the installed spelling', () => {
    expect(pickDefaultBible([ASV, { abbreviation: 'Kjv' }])).toBe('Kjv');
    expect(pickDefaultBible([KJV, ASV], 'asv')).toBe('ASV');
  });

  it('answers undefined when no Bible is installed, whatever was preferred', () => {
    expect(pickDefaultBible([])).toBeUndefined();
    expect(pickDefaultBible([], 'KJV')).toBeUndefined();
  });

  it('treats null and empty preferences as no preference', () => {
    expect(pickDefaultBible([ASV, KJV], null)).toBe('KJV');
    expect(pickDefaultBible([ASV, KJV], '')).toBe('KJV');
  });

  describe('UI-language default', () => {
    const en = { abbreviation: 'KJV', language_code: 'en' };
    const ru = { abbreviation: 'Synodal', language_code: 'ru' };
    const pt = { abbreviation: 'Almeida', language_code: 'pt' };
    const zh = { abbreviation: 'CUV', language_code: 'zh-Hans' };

    it('prefers a Bible in the UI language over KJV when nothing was chosen', () => {
      expect(pickDefaultBible([en, ru], undefined, 'ru')).toBe('Synodal');
      expect(pickDefaultBible([en, pt], null, 'pt-BR')).toBe('Almeida');
      expect(pickDefaultBible([en, zh], undefined, 'zh-Hans')).toBe('CUV');
    });

    it('never overrides the reader\'s own choice', () => {
      expect(pickDefaultBible([en, ru], 'KJV', 'ru')).toBe('KJV');
    });

    it('stays on KJV for an English UI, or when no Bible in the UI language is installed', () => {
      expect(pickDefaultBible([en, ru], undefined, 'en')).toBe('KJV');
      expect(pickDefaultBible([en], undefined, 'ru')).toBe('KJV');
      expect(pickDefaultBible([en, ru])).toBe('KJV');
    });
  });
});
