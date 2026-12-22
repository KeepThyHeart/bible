import { describe, it, expect, beforeEach } from 'vitest';
import { useTextSettingsStore } from './useTextSettingsStore';

const attr = () => document.documentElement.getAttribute('data-supplied-words');
const store = () => useTextSettingsStore.getState();

describe('supplied words setting', () => {
  beforeEach(() => store().resetSettings('bible'));

  it('defaults to italic, on the root element from the start', () => {
    expect(store().settings.bible.suppliedWords).toBe('italic');
    expect(attr()).toBe('italic');
  });

  it('reaches the root element when changed, without detaching the pane from the global font', () => {
    store().updateSettings('bible', { suppliedWords: 'plain' });
    expect(attr()).toBe('plain');
    expect(store().customized.bible).toBe(false);
  });

  it('is restored from a session, and a bad or missing value is not', () => {
    store().loadFromSession({ bible: { suppliedWords: 'plain' } });
    expect(attr()).toBe('plain');
    store().loadFromSession({ bible: { suppliedWords: 'loud' as never } });
    expect(attr()).toBe('plain');
    store().resetSettings('bible');
    store().loadFromSession({ bible: { fontSize: 20 } }); // saved before the setting existed
    expect(attr()).toBe('italic');
  });
});
