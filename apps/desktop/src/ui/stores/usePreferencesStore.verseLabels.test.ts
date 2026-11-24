import { describe, it, expect, beforeEach } from 'vitest';
import { usePreferencesStore, DEFAULT_TYPOGRAPHY } from './usePreferencesStore';

describe('verse label preference', () => {
  beforeEach(() => usePreferencesStore.getState().resetTypography());

  it('defaults to the bare number', () => {
    expect(DEFAULT_TYPOGRAPHY.verseLabelMode).toBe('number');
    expect(usePreferencesStore.getState().typography.verseLabelMode).toBe('number');
  });

  it('round-trips through the session and drops unknown values', () => {
    usePreferencesStore.getState().setTypography({ verseLabelMode: 'bookChapterVerse' });
    const data = usePreferencesStore.getState().getSessionData();
    usePreferencesStore.getState().resetTypography();
    usePreferencesStore.getState().loadFromSession(data);
    expect(usePreferencesStore.getState().typography.verseLabelMode).toBe('bookChapterVerse');

    usePreferencesStore.getState().loadFromSession({ ...data, typography: { ...data.typography, verseLabelMode: 'bogus' as never } });
    expect(usePreferencesStore.getState().typography.verseLabelMode).toBe('number');
  });
});
